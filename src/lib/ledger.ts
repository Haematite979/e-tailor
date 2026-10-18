/**
 * Escrow ledger — append-only double-entry journal (Step 9, spec 3.6/17).
 *
 * Rules enforced here:
 * - rows are NEVER updated or deleted; corrections are reversing entries
 *   (the schema comment and spec agree) — only `create` is used
 * - every journal balances: Σ debit === Σ credit (checked before insert)
 * - amounts are positive integers in minor units; a line carries exactly
 *   one side (debit XOR credit), never both, never neither
 *
 * Accounts (D-042): CASH (asset — money settled at the provider), ESCROW
 * (liability — held per order), PLATFORM_FEE (revenue), TAILOR_AVAILABLE
 * (owed to the tailor). TAILOR_PENDING/PAYOUTS/REFUNDS joined with payouts
 * and dispute refunds (Steps 13/14); PROMO_EXPENSE (Step 15) carries the
 * platform's coupon subsidy when a discounted order releases.
 *
 * Read helpers double as the reconciliation primitives the deploy step's
 * daily job will reuse.
 */
import type { Prisma, LedgerEntry } from "@prisma/client"

import { db } from "@/lib/db"
import type { LedgerAccount } from "@/lib/types"

export type JournalLine = {
  account: LedgerAccount
  /** Minor units. Exactly one of debit/credit must be > 0. */
  debitMinor?: number
  creditMinor?: number
  memo: string
}

type Tx = Prisma.TransactionClient | typeof db

function validAmount(n: number | undefined): boolean {
  return typeof n === "number" && Number.isInteger(n) && n > 0
}

/**
 * Post a balanced journal. Throws BEFORE any insert if the lines don't
 * balance — a half-posted journal is impossible.
 */
export async function postJournal(
  tx: Tx,
  lines: JournalLine[],
  refs: { orderId?: string; payoutId?: string },
): Promise<LedgerEntry[]> {
  if (lines.length < 2) {
    throw new Error("journal needs at least two lines")
  }
  let debits = 0
  let credits = 0
  for (const line of lines) {
    const d = line.debitMinor ?? 0
    const c = line.creditMinor ?? 0
    if ((d > 0) === (c > 0)) {
      throw new Error(`line ${line.account}: exactly one side must be positive`)
    }
    if (!validAmount(d) && !validAmount(c)) {
      throw new Error(`line ${line.account}: amount must be a positive integer`)
    }
    if (line.memo.trim().length === 0) throw new Error("memo required")
    debits += d
    credits += c
  }
  if (debits !== credits) {
    throw new Error(`journal does not balance: DR ${debits} vs CR ${credits}`)
  }

  return tx.ledgerEntry.createMany({
    data: lines.map((line) => ({
      account: line.account,
      orderId: refs.orderId ?? null,
      payoutId: refs.payoutId ?? null,
      debitMinor: line.debitMinor ?? 0,
      creditMinor: line.creditMinor ?? 0,
      memo: line.memo,
    })),
  }).then(() => [] as LedgerEntry[])
}

// ---------------------------------------------------------------------------
// Domain journals (the only shapes money may move in)
// ---------------------------------------------------------------------------

/** Customer paid; provider holds the cash; we owe it to the order's escrow. */
export function postEscrowDeposit(
  tx: Tx,
  args: { orderId: string; orderNumber: string; amountMinor: number },
): Promise<LedgerEntry[]> {
  return postJournal(
    tx,
    [
      { account: "CASH", debitMinor: args.amountMinor, memo: `provider settlement — ${args.orderNumber}` },
      { account: "ESCROW", creditMinor: args.amountMinor, memo: `escrow held — ${args.orderNumber}` },
    ],
    { orderId: args.orderId },
  )
}

/**
 * Escrow releases (completion / admin ruling). Fee is frozen onto the
 * order at release time (approved 1A: env default + per-tailor override).
 * Invoked by Step 10's completion flow and Step 14's admin rulings.
 *
 * `promoMinor` (Step 15, D-080): when the order was placed with a
 * platform-funded coupon, escrow holds subtotal − discount (+ delivery);
 * the platform tops the discount up from PROMO_EXPENSE so the tailor is
 * made whole on the full pre-discount value — the fee is commissioned on
 * that same pre-discount subtotal (the tailor delivered full value).
 */
export function postEscrowRelease(
  tx: Tx,
  args: {
    orderId: string
    orderNumber: string
    amountMinor: number
    feeMinor: number
    promoMinor?: number
  },
): Promise<LedgerEntry[]> {
  const promoMinor = args.promoMinor ?? 0
  if (promoMinor < 0) throw new Error("promo top-up must be ≥ 0")
  if (args.feeMinor < 0 || args.feeMinor >= args.amountMinor + promoMinor) {
    throw new Error("fee must be ≥ 0 and < the released amount")
  }
  const tailorMinor = args.amountMinor + promoMinor - args.feeMinor
  return postJournal(
    tx,
    [
      { account: "ESCROW", debitMinor: args.amountMinor, memo: `escrow released — ${args.orderNumber}` },
      ...(promoMinor > 0
        ? [{ account: "PROMO_EXPENSE" as const, debitMinor: promoMinor, memo: `promo top-up — ${args.orderNumber}` }]
        : []),
      { account: "PLATFORM_FEE", creditMinor: args.feeMinor, memo: `platform commission — ${args.orderNumber}` },
      { account: "TAILOR_AVAILABLE", creditMinor: tailorMinor, memo: `owed to tailor — ${args.orderNumber}` },
    ],
    { orderId: args.orderId },
  )
}

/** Full refund: escrow back out through the provider. */
export function postFullRefund(
  tx: Tx,
  args: { orderId: string; orderNumber: string; amountMinor: number; reason: string },
): Promise<LedgerEntry[]> {
  return postJournal(
    tx,
    [
      { account: "ESCROW", debitMinor: args.amountMinor, memo: `escrow refunded — ${args.orderNumber} (${args.reason})` },
      { account: "CASH", creditMinor: args.amountMinor, memo: `refund paid out — ${args.orderNumber}` },
    ],
    { orderId: args.orderId },
  )
}

/**
 * Partial refund (Step 14, D-073): the admin rules that the customer gets
 * `refundMinor` back and the tailor keeps the rest. One journal, ESCROW
 * fully drained, so no lingering half-state can ever be read by a later
 * ruling:
 *
 *   DR  ESCROW            held            (everything the order held)
 *   DR  PROMO_EXPENSE     promoMinor      (Step 15: coupon top-up — the
 *                                          subsidy is independent of the
 *                                          ruling; the tailor is made
 *                                          whole on the kept share)
 *   CR  CASH              refundMinor     (back to the customer — exactly
 *                                          what they paid)
 *   CR  PLATFORM_FEE      feeMinor        (commission on what the tailor
 *                                          actually keeps — the refunded
 *                                          share is never commissioned)
 *   CR  TAILOR_AVAILABLE  tailorMinor     (the tailor's kept share)
 *
 * The caller computes feeMinor from the SUBTOTAL base (spec Section 5) net
 * of the refund and guarantees refund + fee ≤ held + promo (kept > 0).
 */
export function postPartialRefund(
  tx: Tx,
  args: {
    orderId: string
    orderNumber: string
    heldMinor: number
    refundMinor: number
    feeMinor: number
    reason: string
    promoMinor?: number
  },
): Promise<LedgerEntry[]> {
  if (args.refundMinor <= 0) throw new Error("partial refund must be > 0")
  const promoMinor = args.promoMinor ?? 0
  if (promoMinor < 0) throw new Error("promo top-up must be ≥ 0")
  const tailorMinor = args.heldMinor + promoMinor - args.refundMinor - args.feeMinor
  if (
    args.feeMinor < 0 ||
    args.refundMinor >= args.heldMinor + promoMinor ||
    tailorMinor <= 0
  ) {
    throw new Error("refund and fee must leave the tailor a positive share")
  }
  // Zero-amount lines post NO line — the ledger records movements, not
  // zero placeholders (a refund covering the whole commission base, or a
  // non-coupon order, posts no PLATFORM_FEE / PROMO_EXPENSE line).
  const lines: JournalLine[] = [
    {
      account: "ESCROW",
      debitMinor: args.heldMinor,
      memo: `escrow resolved — ${args.orderNumber} (${args.reason})`,
    },
  ]
  if (promoMinor > 0) {
    lines.push({
      account: "PROMO_EXPENSE",
      debitMinor: promoMinor,
      memo: `promo top-up — ${args.orderNumber}`,
    })
  }
  lines.push(
    {
      account: "CASH",
      creditMinor: args.refundMinor,
      memo: `partial refund paid out — ${args.orderNumber}`,
    },
  )
  if (args.feeMinor > 0) {
    lines.push({
      account: "PLATFORM_FEE",
      creditMinor: args.feeMinor,
      memo: `platform commission — ${args.orderNumber}`,
    })
  }
  lines.push({
    account: "TAILOR_AVAILABLE",
    creditMinor: tailorMinor,
    memo: `owed to tailor — ${args.orderNumber} (kept share after partial refund)`,
  })
  return postJournal(tx, lines, { orderId: args.orderId })
}

// ---------------------------------------------------------------------------
// Payout journals (Step 13) — two-phase, D-064
//
// PENDING   = reserved:   DR TAILOR_AVAILABLE / CR PAYOUTS   (nothing left
//             the platform; a failed payout reverses this exactly)
// PROCESSING→PAID         : DR PAYOUTS / CR CASH             (money left)
// PROCESSING→FAILED       : DR PAYOUTS / CR TAILOR_AVAILABLE (money back)
// PAID→reversed (rare)    : DR CASH / CR TAILOR_AVAILABLE    (provider
//                           clawed a settled transfer back — net journal)
// ---------------------------------------------------------------------------

/** Reserve the tailor's earnings for an outgoing payout. */
export function postPayoutInitiate(
  tx: Tx,
  args: { payoutId: string; reference: string; amountMinor: number },
): Promise<LedgerEntry[]> {
  return postJournal(
    tx,
    [
      { account: "TAILOR_AVAILABLE", debitMinor: args.amountMinor, memo: `payout reserved — ${args.reference}` },
      { account: "PAYOUTS", creditMinor: args.amountMinor, memo: `payout in flight — ${args.reference}` },
    ],
    { payoutId: args.payoutId },
  )
}

/** The transfer settled at the provider — money has left the platform. */
export function postPayoutSettle(
  tx: Tx,
  args: { payoutId: string; reference: string; amountMinor: number },
): Promise<LedgerEntry[]> {
  return postJournal(
    tx,
    [
      { account: "PAYOUTS", debitMinor: args.amountMinor, memo: `payout sent to bank — ${args.reference}` },
      { account: "CASH", creditMinor: args.amountMinor, memo: `transfer settled — ${args.reference}` },
    ],
    { payoutId: args.payoutId },
  )
}

/** The transfer failed after reservation — earnings go back to the tailor. */
export function postPayoutReverse(
  tx: Tx,
  args: { payoutId: string; reference: string; amountMinor: number; cause: string },
): Promise<LedgerEntry[]> {
  return postJournal(
    tx,
    [
      { account: "PAYOUTS", debitMinor: args.amountMinor, memo: `payout in flight — ${args.reference}` },
      { account: "TAILOR_AVAILABLE", creditMinor: args.amountMinor, memo: `payout failed (${args.cause}) — returned — ${args.reference}` },
    ],
    { payoutId: args.payoutId },
  )
}

/** The provider clawed back an already-settled transfer (rare). */
export function postPayoutClawback(
  tx: Tx,
  args: { payoutId: string; reference: string; amountMinor: number },
): Promise<LedgerEntry[]> {
  return postJournal(
    tx,
    [
      { account: "CASH", debitMinor: args.amountMinor, memo: `settled transfer reversed by provider — ${args.reference}` },
      { account: "TAILOR_AVAILABLE", creditMinor: args.amountMinor, memo: `payout reversed — earnings returned — ${args.reference}` },
    ],
    { payoutId: args.payoutId },
  )
}

// ---------------------------------------------------------------------------
// Read-side / reconciliation primitives
// ---------------------------------------------------------------------------

/** Balance of an account: Σ credits − Σ debits (liability convention). */
export async function accountBalanceMinor(account: LedgerAccount): Promise<number> {
  const agg = await db.ledgerEntry.aggregate({
    where: { account },
    _sum: { debitMinor: true, creditMinor: true },
  })
  return (agg._sum.creditMinor ?? 0) - (agg._sum.debitMinor ?? 0)
}

/** Escrow currently held for one order: Σ credits − Σ debits on ESCROW. */
export async function orderEscrowHeldMinor(orderId: string): Promise<number> {
  const agg = await db.ledgerEntry.aggregate({
    where: { orderId, account: "ESCROW" },
    _sum: { debitMinor: true, creditMinor: true },
  })
  return (agg._sum.creditMinor ?? 0) - (agg._sum.debitMinor ?? 0)
}

/** Global invariant: the ledger balances to the naira (spec 16). */
export async function ledgerBalances(): Promise<boolean> {
  const agg = await db.ledgerEntry.aggregate({
    _sum: { debitMinor: true, creditMinor: true },
  })
  return (agg._sum.debitMinor ?? 0) === (agg._sum.creditMinor ?? 0)
}

// ---------------------------------------------------------------------------
// Per-tailor attribution (Step 13, D-065)
//
// Ledger accounts are GLOBAL strings — a tailor's balances are derived by
// attributing each line through its references, which the domain journals
// always set:
// - earnings lines (escrow releases) carry orderId  → order.tailorId
// - payout lines (initiate/settle/reverse) carry payoutId → payout.tailorId
// No per-tailor account columns, no schema change, append-only history
// untouched — the aggregates below are the ONLY way balances are read.
// ---------------------------------------------------------------------------

/** Earnings currently withdrawable by this tailor. */
export async function tailorAvailableMinor(tx: Tx, tailorId: string): Promise<number> {
  const credits = await tx.ledgerEntry.aggregate({
    where: {
      account: "TAILOR_AVAILABLE",
      creditMinor: { gt: 0 },
      OR: [{ order: { tailorId } }, { payout: { tailorId } }],
    },
    _sum: { creditMinor: true },
  })
  const debits = await tx.ledgerEntry.aggregate({
    where: {
      account: "TAILOR_AVAILABLE",
      debitMinor: { gt: 0 },
      payout: { tailorId },
    },
    _sum: { debitMinor: true },
  })
  return (credits._sum.creditMinor ?? 0) - (debits._sum.debitMinor ?? 0)
}

/** Payout money currently in flight (reserved or at the provider). */
export async function tailorInFlightMinor(tx: Tx, tailorId: string): Promise<number> {
  const agg = await tx.ledgerEntry.aggregate({
    where: { account: "PAYOUTS", payout: { tailorId } },
    _sum: { debitMinor: true, creditMinor: true },
  })
  return (agg._sum.creditMinor ?? 0) - (agg._sum.debitMinor ?? 0)
}

/** Escrow currently held for this tailor's in-work orders. */
export async function tailorPendingEscrowMinor(tx: Tx, tailorId: string): Promise<number> {
  const agg = await tx.ledgerEntry.aggregate({
    where: { account: "ESCROW", order: { tailorId } },
    _sum: { debitMinor: true, creditMinor: true },
  })
  return (agg._sum.creditMinor ?? 0) - (agg._sum.debitMinor ?? 0)
}

/** Lifetime net earnings: every escrow release credited to this tailor. */
export async function tailorLifetimeEarnedMinor(tx: Tx, tailorId: string): Promise<number> {
  const agg = await tx.ledgerEntry.aggregate({
    where: {
      account: "TAILOR_AVAILABLE",
      creditMinor: { gt: 0 },
      order: { tailorId },
    },
    _sum: { creditMinor: true },
  })
  return agg._sum.creditMinor ?? 0
}
