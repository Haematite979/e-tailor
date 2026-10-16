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
 * (owed to the tailor). TAILOR_PENDING/PAYOUTS/REFUNDS join when payouts
 * and dispute refunds land (Steps 13/14).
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
 */
export function postEscrowRelease(
  tx: Tx,
  args: {
    orderId: string
    orderNumber: string
    amountMinor: number
    feeMinor: number
  },
): Promise<LedgerEntry[]> {
  if (args.feeMinor < 0 || args.feeMinor >= args.amountMinor) {
    throw new Error("fee must be ≥ 0 and < the released amount")
  }
  const tailorMinor = args.amountMinor - args.feeMinor
  return postJournal(
    tx,
    [
      { account: "ESCROW", debitMinor: args.amountMinor, memo: `escrow released — ${args.orderNumber}` },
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
