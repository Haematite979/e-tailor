/**
 * Order lifecycle state machine + money-moving orchestrators (Step 10,
 * spec 3.5/3.6/5/13).
 *
 * The transition table is the single source of truth for which status may
 * follow which; every mutation path (tailor/customer actions, webhook,
 * cron sweeps) funnels through `canTransition` before touching the DB, and
 * every actual flip uses a CONDITIONAL updateMany keyed on the expected
 * current status — under concurrency exactly one caller wins and the loser
 * no-ops (the same pattern the Step 9 webhook uses for Payment PENDING →
 * SUCCESS).
 *
 * The two orchestrators here (`completeOrderAndRelease`,
 * `refundPaidOrder`) are the ONLY ways escrow may leave an order in this
 * step: completion releases (fee + tailor credit), cancellation/refund
 * returns it to CASH. Both take a transaction client so callers wrap them
 * atomically with their status flip, event and audit rows.
 */
import type { OrderStatus, Prisma } from "@prisma/client"

import { db } from "@/lib/db"
import { postEscrowRelease, postFullRefund } from "@/lib/ledger"
import { recomputeTailorMetrics } from "@/lib/performance"
import { resolveCommissionBpsTx } from "@/lib/payments"

type Tx = Prisma.TransactionClient

// ---------------------------------------------------------------------------
// Transition table
// ---------------------------------------------------------------------------

/**
 * Spec 3.5 pipeline:
 * REQUESTED → QUOTED (optional counter-offer) → ACCEPTED → PAID_ESCROW →
 * IN_PROGRESS → READY_FOR_FITTING (optional) → ADJUSTMENTS (optional) →
 * READY_FOR_DELIVERY → DELIVERED → COMPLETED, plus CANCELLED / DISPUTED /
 * REFUNDED.
 *
 * DISPUTED edges exist so Step 14's dispute opener and the admin rulings
 * (incl. REDO → ADJUSTMENTS) never need a migration of this map.
 */
export const ORDER_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  REQUESTED: ["QUOTED", "ACCEPTED", "CANCELLED"],
  QUOTED: ["ACCEPTED", "REQUESTED", "CANCELLED"],
  ACCEPTED: ["PAID_ESCROW", "CANCELLED", "REFUNDED"],
  PAID_ESCROW: ["IN_PROGRESS", "REFUNDED"],
  IN_PROGRESS: ["READY_FOR_FITTING", "READY_FOR_DELIVERY", "DISPUTED"],
  READY_FOR_FITTING: ["IN_PROGRESS", "ADJUSTMENTS", "DISPUTED"],
  ADJUSTMENTS: ["READY_FOR_FITTING", "READY_FOR_DELIVERY", "DISPUTED"],
  READY_FOR_DELIVERY: ["DELIVERED", "DISPUTED"],
  DELIVERED: ["COMPLETED", "DISPUTED", "REFUNDED"],
  COMPLETED: [],
  CANCELLED: [],
  // REDO (Step 14, D-073): the admin rules the tailor reworks the garment —
  // back down the pipeline to ADJUSTMENTS, no money moves, and the order
  // later completes through the normal release path.
  DISPUTED: ["COMPLETED", "REFUNDED", "CANCELLED", "ADJUSTMENTS"],
  REFUNDED: [],
}

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from]?.includes(to) ?? false
}

/** Statuses where the job occupies one of the tailor's capacity slots. */
export const ACTIVE_JOB_STATUSES: readonly OrderStatus[] = [
  "ACCEPTED",
  "PAID_ESCROW",
  "IN_PROGRESS",
  "READY_FOR_FITTING",
  "ADJUSTMENTS",
  "READY_FOR_DELIVERY",
  "DELIVERED",
]

/** Statuses a customer-side "pay into escrow" is offered in (D-043, Step 10). */
export const PAYABLE_STATUSES: readonly OrderStatus[] = ["ACCEPTED"]

/**
 * The cancellation matrix's admin-refundable statuses (Step 15, D-083):
 * paid, pre-delivery. DELIVERED belongs to the customer's confirm window
 * (and the dispute path); DISPUTED belongs to the disputes console.
 * refundPaidOrder's `from` list — shared by the admin refund action and
 * the verification suite so the two can never drift.
 */
export const PRE_DELIVERY_REFUNDABLE: readonly OrderStatus[] = [
  "PAID_ESCROW",
  "IN_PROGRESS",
  "READY_FOR_FITTING",
  "ADJUSTMENTS",
  "READY_FOR_DELIVERY",
]

export function autoreleaseHours(): number {
  const env = Number.parseInt(process.env.AUTORELEASE_HOURS ?? "", 10)
  return Number.isInteger(env) && env >= 1 && env <= 24 * 30 ? env : 72
}

export function orderSlaHours(): number {
  const env = Number.parseInt(process.env.ORDER_SLA_HOURS ?? "", 10)
  return Number.isInteger(env) && env >= 1 && env <= 24 * 30 ? env : 24
}

/** Fitting/adjustment rounds included with the order (max across items' listings). */
export async function revisionsIncluded(tx: Tx, orderId: string): Promise<number> {
  const items = await tx.orderItem.findMany({
    where: { orderId },
    select: { listing: { select: { revisionsIncluded: true } } },
  })
  if (items.length === 0) return 1
  return Math.max(...items.map((i) => i.listing.revisionsIncluded))
}

/** Adjustment rounds already consumed (ADJUSTMENTS entries in the event log). */
export async function adjustmentsUsed(tx: Tx, orderId: string): Promise<number> {
  const events = await tx.orderEvent.findMany({
    where: { orderId, status: "ADJUSTMENTS" },
    select: { id: true },
  })
  return events.length
}

// ---------------------------------------------------------------------------
// Orchestrators — the only escrow exits (Steps 10 + 14 rulings)
// ---------------------------------------------------------------------------

export type ReleaseOutcome = "released" | "not-delivered" | "already-completed"

/**
 * Release escrow and complete the order (fee frozen to the order row at
 * release time, D-045; fee base is the SUBTOTAL per spec Section 5 — the
 * delivery fee is the tailor's cost pass-through, not commissioned).
 *
 * Shared by the Step 10 delivery confirmation (`from` defaults to
 * DELIVERED) and the Step 14 admin RELEASE ruling (`from: ["DISPUTED"]`) —
 * one code path, so fee math, journals, events and metric hooks can never
 * drift between the two.
 *
 * Returns "not-delivered"/"already-completed" when the conditional flip
 * loses; the caller decides whether that is an error. All writes share the
 * caller's transaction: flip, fee freeze, journal, event.
 */
export async function completeOrderAndRelease(
  tx: Tx,
  args: {
    orderId: string
    actorId: string | null
    note?: string
    /** Statuses the release may start from (default: DELIVERED). */
    from?: readonly OrderStatus[]
  },
): Promise<ReleaseOutcome> {
  const allowedFrom = args.from ?? ["DELIVERED"]
  const order = await tx.order.findUnique({
    where: { id: args.orderId },
    select: {
      id: true,
      number: true,
      status: true,
      subtotalMinor: true,
      totalMinor: true,
      discountMinor: true,
      platformFeeMinor: true,
      tailorId: true,
    },
  })
  if (!order) throw new Error("order not found")

  if (order.status === "COMPLETED") return "already-completed"
  if (!allowedFrom.includes(order.status)) return "not-delivered"

  // The tailor's commission profile is read at release time (D-045); the
  // platform default resolves through the editable setting row (D-081).
  const tailor = await tx.tailorProfile.findUnique({
    where: { id: order.tailorId },
    select: { commissionBps: true },
  })
  const bps = await resolveCommissionBpsTx(tx, tailor?.commissionBps ?? null)
  // Fee base is the PRE-DISCOUNT subtotal (D-080): the tailor delivered
  // full value; the coupon is the platform's subsidy, not the tailor's.
  const feeMinor = Math.round((order.subtotalMinor * bps) / 10_000)

  const flipped = await tx.order.updateMany({
    where: { id: order.id, status: order.status },
    data: { status: "COMPLETED", platformFeeMinor: feeMinor },
  })
  if (flipped.count === 0) return "already-completed"

  await postEscrowRelease(tx, {
    orderId: order.id,
    orderNumber: order.number,
    amountMinor: order.totalMinor,
    feeMinor,
    promoMinor: order.discountMinor > 0 ? order.discountMinor : undefined,
  })

  await tx.orderEvent.create({
    data: {
      orderId: order.id,
      status: "COMPLETED",
      actorId: args.actorId,
      note:
        args.note ??
        `Delivery confirmed — escrow released (${(feeMinor / 100).toLocaleString("en-NG", {
          style: "currency",
          currency: "NGN",
          maximumFractionDigits: 0,
        })} platform fee, remainder to the tailor)`,
    },
  })

  // Completion moves the completion-rate numerator (Step 12).
  await recomputeTailorMetrics(order.tailorId, tx)

  return "released"
}

export type RefundOutcome = "refunded" | "already-refunded" | "not-refundable"

/**
 * Full refund of whatever escrow is actually held for the order (computed
 * from the ledger, never from the order row — the ledger is the truth).
 * The conditional status flip makes it idempotent under concurrency and
 * safe to retry. `from` restricts the statuses a refund may start from;
 * the cancellation matrix (spec Section 5) decides at the call site.
 */
export async function refundPaidOrder(
  tx: Tx,
  args: {
    orderId: string
    from: readonly OrderStatus[]
    actorId: string | null
    reason: string
  },
): Promise<RefundOutcome> {
  const order = await tx.order.findUnique({
    where: { id: args.orderId },
    select: { id: true, number: true, status: true, tailorId: true },
  })
  if (!order) throw new Error("order not found")

  if (order.status === "REFUNDED") return "already-refunded"
  if (!args.from.includes(order.status)) return "not-refundable"

  const held = await tx.ledgerEntry.aggregate({
    where: { orderId: order.id, account: "ESCROW" },
    _sum: { debitMinor: true, creditMinor: true },
  })
  const heldMinor = (held._sum.creditMinor ?? 0) - (held._sum.debitMinor ?? 0)

  const flipped = await tx.order.updateMany({
    where: { id: order.id, status: order.status },
    data: { status: "REFUNDED" },
  })
  if (flipped.count === 0) return "already-refunded"

  if (heldMinor > 0) {
    await postFullRefund(tx, {
      orderId: order.id,
      orderNumber: order.number,
      amountMinor: heldMinor,
      reason: args.reason,
    })
  }

  await tx.orderEvent.create({
    data: {
      orderId: order.id,
      status: "REFUNDED",
      actorId: args.actorId,
      note: `Full refund — ${args.reason}${
        heldMinor > 0
          ? ` (${(heldMinor / 100).toLocaleString("en-NG", {
              style: "currency",
              currency: "NGN",
              maximumFractionDigits: 0,
            })} returned from escrow)`
          : " (no escrow was held)"
      }`,
    },
  })

  // A refund is a terminal non-completion — it moves the denominator
  // (Step 12).
  await recomputeTailorMetrics(order.tailorId, tx)

  return "refunded"
}

// ---------------------------------------------------------------------------
// Read helpers
// ---------------------------------------------------------------------------

/** Does this order have a successful escrow deposit (the webhook's word)? */
export async function hasPaidDeposit(tx: Tx, orderId: string): Promise<boolean> {
  const deposit = await tx.payment.findFirst({
    where: { orderId, kind: "ESCROW_DEPOSIT", status: "SUCCESS" },
    select: { id: true },
  })
  return deposit != null
}

/** Capacity slots in use by the tailor's active jobs. */
export async function activeJobCount(tx: Tx, tailorId: string): Promise<number> {
  return tx.order.count({
    where: { tailorId, status: { in: [...ACTIVE_JOB_STATUSES] } },
  })
}
