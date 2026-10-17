/**
 * Payout flow orchestrators (Step 13, spec 3.6/5).
 *
 * The one place payouts move — the manual action, the weekly sweep and
 * the retry/stuck recovery all funnel through here. Trust rules (the
 * order-flow.ts discipline):
 * - every status flip is a CONDITIONAL updateMany keyed on the expected
 *   current status: concurrent callers race safely, the loser no-ops
 * - the reservation journal commits in the SAME transaction as the
 *   balance re-read, so "available" can never go negative even if two
 *   requests race (the second sees the first's debit)
 * - provider calls happen OUTSIDE transactions (no distributed tx) — the
 *   crash window between "row created" and "provider accepted" is closed
 *   by the stuck-PENDING sweep, which re-drives with the same reference
 * - notifications and audits fire AFTER the transaction commits
 *
 * States (PayoutStatus):
 *   PENDING    row + reservation journal exist; provider not yet accepted
 *   PROCESSING provider accepted the transfer; settlement pending
 *   PAID       transfer.success webhook posted the settle journal
 *   FAILED     provider rejected / transfer.failed — reservation reversed
 *              exactly; retried with backoff up to PAYOUT_RETRY_MAX
 */
import type { Prisma } from "@prisma/client"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { notifyUser } from "@/lib/notify"
import {
  postPayoutClawback,
  postPayoutInitiate,
  postPayoutReverse,
  postPayoutSettle,
  tailorAvailableMinor,
} from "@/lib/ledger"
import { getPayoutProvider, newPayoutReference, payoutKnobs, DuplicateTransferError } from "@/lib/payouts"

// Tx is only needed by rearmPayout (the sweep composes it per payout).
type Tx = Prisma.TransactionClient | typeof db

export type CreatePayoutResult =
  | { ok: true; payoutId: string }
  | { ok: false; error: string }

/** Discriminated so the caller narrows on `ok`, never on property sniffing. */
type CreatePayoutTxResult =
  | { ok: false; error: string }
  | {
      ok: true
      payoutId: string
      reference: string
      amountMinor: number
      bankCode: string
      accountNumberLast4: string
    }

/**
 * Create a payout request: guard, reserve, journal — one transaction it
 * owns itself (callers don't need to compose other writes into it). The
 * audit fires AFTER the commit — logAudit runs on the global client and
 * must never share a SQLite transaction (single-writer discipline).
 *
 * This function enforces the invariants that must never be bypassed:
 * bank present, no in-flight payout, amount within [min, available].
 */
export async function createPayout(
  args: {
    tailorId: string
    amountMinor: number
    currency: string
    reason: string
    /** Audit actor (the tailor, or the system sweep user). */
    actorId: string
    /** Live studios only; SUSPENDED tailors still own their money. */
    requireActiveProfile?: boolean
  },
): Promise<CreatePayoutResult> {
  const knobs = payoutKnobs()

  const created = await db.$transaction(async (tx): Promise<CreatePayoutTxResult> => {
    const tailor = await tx.tailorProfile.findUnique({
      where: { id: args.tailorId },
      select: {
        id: true,
        status: true,
        bank: true,
      },
    })
    if (!tailor) return { ok: false, error: "Studio not found." }
    if (args.requireActiveProfile !== false && !isLiveStudio(tailor.status)) {
      // SUSPENDED tailors may still withdraw what they earned — but
      // DRAFT / REJECTED / PENDING_REVIEW studios have never gone live.
      return { ok: false, error: "Your studio is not active yet." }
    }
    if (!tailor.bank || !tailor.bank.providerRecipientCode) {
      return { ok: false, error: "Add a payout bank account first (Studio → Onboarding)." }
    }
    if (!Number.isInteger(args.amountMinor) || args.amountMinor <= 0) {
      return { ok: false, error: "Enter a valid amount." }
    }
    if (args.amountMinor < knobs.minMinor) {
      return {
        ok: false,
        error: `The minimum payout is ₦${(knobs.minMinor / 100).toLocaleString("en-NG")}.`,
      }
    }

    const inFlight = await tx.payout.count({
      where: { tailorId: args.tailorId, status: { in: ["PENDING", "PROCESSING"] } },
    })
    if (inFlight > 0) {
      return { ok: false, error: "You already have a payout on the way — wait for it to finish." }
    }

    // Balance re-read INSIDE this transaction: a concurrent request's
    // debit is visible here (SQLite serializes writers), so available can
    // never go negative.
    const available = await tailorAvailableMinor(tx, args.tailorId)
    if (args.amountMinor > available) {
      return { ok: false, error: "That's more than your available balance." }
    }

    const reference = newPayoutReference()
    const payout = await tx.payout.create({
      data: {
        tailorId: args.tailorId,
        amountMinor: args.amountMinor,
        currency: args.currency,
        status: "PENDING",
        provider: getPayoutProvider().name,
        providerRef: reference,
        reason: args.reason,
        bankCode: tailor.bank.bankCode,
        accountNumberLast4: tailor.bank.accountNumberLast4,
      },
      select: { id: true },
    })

    await postPayoutInitiate(tx, {
      payoutId: payout.id,
      reference,
      amountMinor: args.amountMinor,
    })

    return {
      ok: true,
      payoutId: payout.id,
      reference,
      amountMinor: args.amountMinor,
      bankCode: tailor.bank.bankCode,
      accountNumberLast4: tailor.bank.accountNumberLast4,
    }
  })

  if (!created.ok) return { ok: false, error: created.error }

  await logAudit(args.actorId, "payout.created", `payout:${created.payoutId}`, {
    tailorId: args.tailorId,
    reference: created.reference,
    amountMinor: created.amountMinor,
    reason: args.reason,
    bankCode: created.bankCode,
    accountNumberLast4: created.accountNumberLast4,
  })

  return { ok: true, payoutId: created.payoutId }
}

/** DRAFT/REJECTED studios never went live; everyone else may withdraw. */
function isLiveStudio(status: string): boolean {
  return status === "ACTIVE" || status === "SUSPENDED"
}

/**
 * Drive a PENDING payout through the provider: on acceptance flip to
 * PROCESSING; on rejection fail it (reservation reversed). Idempotent —
 * a payout already PROCESSING/PAID is a no-op, which is what makes the
 * crash-recovery sweep safe to re-run.
 */
export async function drivePayout(payoutId: string, actorId: string): Promise<"processing" | "failed" | "noop"> {
  const payout = await db.payout.findUnique({
    where: { id: payoutId },
    select: {
      id: true,
      status: true,
      amountMinor: true,
      currency: true,
      providerRef: true,
      attempts: true,
      tailorId: true,
      tailor: { select: { bank: { select: { providerRecipientCode: true } } } },
    },
  })
  if (!payout) return "noop"
  if (payout.status !== "PENDING") return "noop"
  if (!payout.providerRef || !payout.tailor.bank?.providerRecipientCode) {
    return failPayout(payoutId, actorId, "missing bank details")
  }

  try {
    await getPayoutProvider().initiateTransfer({
      reference: payout.providerRef,
      amountMinor: payout.amountMinor,
      currency: payout.currency,
      recipientCode: payout.tailor.bank.providerRecipientCode,
      reason: "E-Tailor earnings payout",
    })
  } catch (err) {
    if (err instanceof DuplicateTransferError) {
      // A previous attempt already created this transfer at the provider
      // (crash between the provider call and our flip) — it's in flight,
      // so falling through to the PROCESSING flip below is CORRECT and
      // the webhook will settle it. Reversing here would return money
      // that is already on its way to the bank.
    } else {
      console.error(`[payout] initiate failed for ${payout.providerRef}`, err)
      return failPayout(payoutId, actorId, "provider rejected the transfer")
    }
  }

  const flipped = await db.payout.updateMany({
    where: { id: payout.id, status: "PENDING" },
    data: { status: "PROCESSING", attempts: { increment: 1 } },
  })
  return flipped.count > 0 ? "processing" : "noop"
}

/**
 * Fail a payout: conditional flip to FAILED + the exact reversing journal
 * (earnings return to the tailor). Notifies the tailor on every failure;
 * notifies admins once the attempt budget is exhausted (terminal).
 */
export async function failPayout(payoutId: string, actorId: string, cause: string): Promise<"failed" | "noop"> {
  const knobs = payoutKnobs()

  const result = await db.$transaction(async (tx) => {
    const payout = await tx.payout.findUnique({
      where: { id: payoutId },
      select: { id: true, status: true, amountMinor: true, providerRef: true, attempts: true, tailorId: true },
    })
    if (!payout || (payout.status !== "PENDING" && payout.status !== "PROCESSING")) {
      return null
    }

    // Conditional flip: exactly one concurrent caller wins and posts the
    // reversing journal; the loser matches zero rows and no-ops.
    const flipped = await tx.payout.updateMany({
      where: { id: payout.id, status: payout.status },
      data: { status: "FAILED", attempts: { increment: 1 }, processedAt: new Date() },
    })
    if (flipped.count === 0) return null

    await postPayoutReverse(tx, {
      payoutId: payout.id,
      reference: payout.providerRef ?? payout.id,
      amountMinor: payout.amountMinor,
      cause,
    })

    return { ...payout, attempts: payout.attempts + 1 }
  })

  if (!result) return "noop"

  const terminal = result.attempts >= knobs.retryMax

  await logAudit(actorId, "payout.failed", `payout:${result.id}`, {
    reference: result.providerRef,
    cause,
    attempts: result.attempts,
    terminal,
    amountMinor: result.amountMinor,
  })

  // The tailor hears about every failure — it's their money.
  await notifyTailor(result.tailorId, {
    type: "payout.failed",
    title: terminal ? "Payout failed — we need to check your bank details" : "Payout failed — we'll retry automatically",
    body: terminal
      ? `A payout of ₦${(result.amountMinor / 100).toLocaleString("en-NG")} could not be delivered after ${result.attempts} attempts (${cause}). Update your bank details under Earnings, then request it again — or contact support.`
      : `A payout of ₦${(result.amountMinor / 100).toLocaleString("en-NG")} didn't go through (${cause}). The money is back in your available balance and we'll retry it automatically.`,
    href: "/studio/earnings",
  })

  if (terminal) {
    await notifyAdmins({
      type: "payout.failed",
      title: `Terminal payout failure — ${result.providerRef}`,
      body: `Payout ${result.providerRef} failed ${result.attempts} times (${cause}). Money has been returned to the tailor's balance. Needs manual attention.`,
      href: "/admin",
    })
  }

  return "failed"
}

/**
 * Settle a payout (transfer.success webhook): conditional flip to PAID +
 * the settle journal (money left the platform) + tailor notification.
 */
export async function settlePayout(payoutId: string, actorId: string): Promise<"paid" | "noop"> {
  const result = await db.$transaction(async (tx) => {
    const flipped = await tx.payout.updateMany({
      where: { id: payoutId, status: "PROCESSING" },
      data: { status: "PAID", processedAt: new Date() },
    })
    if (flipped.count === 0) return null

    const payout = await tx.payout.findUnique({
      where: { id: payoutId },
      select: { id: true, amountMinor: true, providerRef: true, tailorId: true },
    })
    if (!payout) return null

    await postPayoutSettle(tx, {
      payoutId,
      reference: payout.providerRef ?? payout.id,
      amountMinor: payout.amountMinor,
    })
    return payout
  })

  if (!result) return "noop"

  await logAudit(actorId, "payout.paid", `payout:${payoutId}`, {
    reference: result.providerRef,
    amountMinor: result.amountMinor,
  })

  await notifyTailor(result.tailorId, {
    type: "payout.sent",
    title: `Payout sent — ₦${(result.amountMinor / 100).toLocaleString("en-NG")}`,
    body: "Your earnings are on the way to your bank account. Depending on your bank it can take a few minutes to a few hours to land.",
    href: "/studio/earnings",
  })

  return "paid"
}

/**
 * A settled transfer was reversed by the provider (rare): PAID → FAILED
 * with the net clawback journal (money returned to the tailor).
 */
export async function clawbackPayout(payoutId: string, actorId: string): Promise<"failed" | "noop"> {
  const result = await db.$transaction(async (tx) => {
    const flipped = await tx.payout.updateMany({
      where: { id: payoutId, status: "PAID" },
      data: { status: "FAILED", processedAt: new Date() },
    })
    if (flipped.count === 0) return null

    const payout = await tx.payout.findUnique({
      where: { id: payoutId },
      select: { id: true, amountMinor: true, providerRef: true, tailorId: true },
    })
    if (!payout) return null

    await postPayoutClawback(tx, {
      payoutId,
      reference: payout.providerRef ?? payout.id,
      amountMinor: payout.amountMinor,
    })
    return payout
  })

  if (!result) return "noop"

  await logAudit(actorId, "payout.clawed_back", `payout:${payoutId}`, {
    reference: result.providerRef,
    amountMinor: result.amountMinor,
  })

  await notifyTailor(result.tailorId, {
    type: "payout.failed",
    title: "A settled payout was reversed by the bank",
    body: `The transfer of ₦${(result.amountMinor / 100).toLocaleString("en-NG")} was returned to us. The money is back in your available balance — check your bank details, then request it again.`,
    href: "/studio/earnings",
  })
  return "failed"
}

/** Re-arm a FAILED payout for another attempt (the retry sweep). */
export async function rearmPayout(
  tx: Tx,
  payoutId: string,
): Promise<{ ok: true; reference: string; amountMinor: number; currency: string; recipientCode: string | null } | { ok: false }> {
  const payout = await tx.payout.findUnique({
    where: { id: payoutId },
    select: {
      id: true, status: true, amountMinor: true, currency: true,
      providerRef: true, tailorId: true,
      tailor: { select: { bank: { select: { providerRecipientCode: true } } } },
    },
  })
  if (!payout || payout.status !== "FAILED" || !payout.providerRef) return { ok: false }

  const flipped = await tx.payout.updateMany({
    where: { id: payout.id, status: "FAILED" },
    data: { status: "PENDING" },
  })
  if (flipped.count === 0) return { ok: false }

  await postPayoutInitiate(tx, {
    payoutId: payout.id,
    reference: payout.providerRef,
    amountMinor: payout.amountMinor,
  })

  return {
    ok: true,
    reference: payout.providerRef,
    amountMinor: payout.amountMinor,
    currency: payout.currency,
    recipientCode: payout.tailor.bank?.providerRecipientCode ?? null,
  }
}

// ---------------------------------------------------------------------------
// Notification fan-out helpers
// ---------------------------------------------------------------------------

type PayoutNotify = {
  type: "payout.sent" | "payout.failed"
  title: string
  body: string
  href: string
}

async function notifyTailor(tailorId: string, n: PayoutNotify): Promise<void> {
  const tailor = await db.tailorProfile.findUnique({
    where: { id: tailorId },
    select: { userId: true },
  })
  if (!tailor) return
  await notifyUser({ userId: tailor.userId, ...n })
}

/** Admin alert — every ADMIN-role user (spec 5: "failed payouts alert admin"). */
export async function notifyAdmins(n: { type: "payout.failed"; title: string; body: string; href: string }): Promise<void> {
  // roles is a Json column (D-002) and SQLite's JsonFilter has no
  // array_contains — filter in JS over the tiny user table instead (the
  // same defensive cast rbac.ts uses for Json roles).
  const users = await db.user.findMany({ select: { id: true, roles: true } })
  const admins = users.filter((u) => Array.isArray(u.roles) && u.roles.includes("ADMIN"))
  for (const a of admins) {
    await notifyUser({ userId: a.id, ...n })
  }
}
