/**
 * Dispute domain (Step 14, spec 3.9 / 3.12 / Section 5):
 *
 *   OPEN → TAILOR_RESPONDED → UNDER_REVIEW → RESOLVED
 *
 * Escrow stays FROZEN while a dispute is open — no journals touch the
 * order between the DISPUTED flip and the admin ruling. The four rulings
 * (spec 3.9) are the only ways out, and each is an orchestrator sharing
 * the Step 10 escrow exits so fee math and metric hooks can never drift:
 *
 *   RELEASE        → completeOrderAndRelease(from: ["DISPUTED"])
 *   FULL_REFUND    → refundPaidOrder(from: ["DISPUTED"])
 *   PARTIAL_REFUND → postPartialRefund (D-073 four-line journal)
 *   REDO           → order back to ADJUSTMENTS, no money moves
 *
 * Every status flip is a CONDITIONAL updateMany keyed on the expected
 * current state, so races (auto-release sweep vs. dispute opener, two
 * admins ruling at once) collapse to exactly one winner; the loser gets
 * an honest "lost the race" outcome, never a double-write.
 *
 * Outcomes feed the tailor's dispute rate the moment a dispute is OPENED
 * (result-independent, D-077) via recomputeTailorMetrics.
 */
import type { Prisma } from "@prisma/client"

import { completeOrderAndRelease, refundPaidOrder } from "@/lib/order-flow"
import { postPartialRefund } from "@/lib/ledger"
import { recomputeTailorMetrics } from "@/lib/performance"
import { resolveCommissionBpsTx } from "@/lib/payments"
import { notifyOrderEvent } from "@/lib/notify"
import type { DisputeResolution } from "@/lib/types"

type Tx = Prisma.TransactionClient

/**
 * Statuses a dispute may be opened from (D-072) — exactly the five
 * DISPUTED edges the Step 10 transition table pre-declared. Spec 3.9 says
 * "after delivery", but the cancellation matrix (Section 5) also routes
 * in-progress conflicts to an admin decision, and the customer needs a
 * remedy when a paid order stalls — so the window spans paid-work states
 * through delivery, ending when escrow auto-releases (COMPLETED is not
 * disputable; the AUTORELEASE_HOURS knob IS the configurable window).
 */
export const DISPUTE_OPENABLE_STATUSES = [
  "IN_PROGRESS",
  "READY_FOR_FITTING",
  "ADJUSTMENTS",
  "READY_FOR_DELIVERY",
  "DELIVERED",
] as const

/** Dispute statuses a ruling may start from (UNDER_REVIEW is encouraged
 * but an obvious case may be ruled straight away). */
const ACTIVE_DISPUTE_STATUSES = ["OPEN", "TAILOR_RESPONDED", "UNDER_REVIEW"] as const

export const DISPUTE_PHOTO_RE = /^\/api\/files\/dispute\/[a-f0-9]{32}\.(jpg|png|webp)$/

export type OpenOutcome =
  | { ok: true; disputeId: string }
  | { ok: false; reason: "not-found" | "not-eligible" | "lost-race" }

function ngn(minor: number): string {
  return (minor / 100).toLocaleString("en-NG", {
    style: "currency",
    currency: "NGN",
    maximumFractionDigits: 0,
  })
}

/**
 * Customer opens a dispute. Eligibility is STRUCTURAL — the flip's WHERE
 * clause carries every rule (my order + openable status + no dispute yet),
 * and the read afterwards only checks that a successful escrow deposit
 * exists. The OrderEvent and the customer's opening DisputeMessage are
 * written in the same transaction; notifications fire after commit via
 * the caller-friendly async wrapper below.
 */
export async function openDispute(
  tx: Tx,
  args: { orderId: string; customerId: string; reason: string; photos: string[] },
): Promise<OpenOutcome> {
  const order = await tx.order.findUnique({
    where: { id: args.orderId },
    select: {
      id: true,
      number: true,
      customerId: true,
      tailorId: true,
      status: true,
      payments: { where: { kind: "ESCROW_DEPOSIT", status: "SUCCESS" }, select: { id: true } },
    },
  })
  if (!order || order.customerId !== args.customerId) return { ok: false, reason: "not-found" }

  const openable = (DISPUTE_OPENABLE_STATUSES as readonly string[]).includes(order.status)
  const existing = await tx.dispute.findUnique({
    where: { orderId: order.id },
    select: { id: true },
  })
  if (!openable || existing || order.payments.length === 0) {
    return { ok: false, reason: "not-eligible" }
  }

  // Race-safe flip: if the auto-release sweep completed the order (or
  // anything else moved it) between the read and this write, count === 0.
  const flipped = await tx.order.updateMany({
    where: {
      id: order.id,
      customerId: args.customerId,
      status: { in: [...DISPUTE_OPENABLE_STATUSES] },
      dispute: null,
    },
    data: { status: "DISPUTED" },
  })
  if (flipped.count === 0) return { ok: false, reason: "lost-race" }

  const dispute = await tx.dispute.create({
    data: {
      orderId: order.id,
      openedBy: args.customerId,
      reason: args.reason,
      evidence: args.photos,
      status: "OPEN",
    },
  })

  await tx.disputeMessage.create({
    data: {
      disputeId: dispute.id,
      authorId: args.customerId,
      role: "CUSTOMER",
      body: args.reason,
      photos: args.photos,
    },
  })

  await tx.orderEvent.create({
    data: {
      orderId: order.id,
      status: "DISPUTED",
      actorId: args.customerId,
      note: `Dispute opened — escrow is frozen while the platform reviews: ${args.reason.slice(0, 200)}`,
    },
  })

  // The dispute rate counts OPENED disputes regardless of outcome (D-077).
  await recomputeTailorMetrics(order.tailorId, tx)

  return { ok: true, disputeId: dispute.id }
}

/** Post-commit notification for openDispute (fire after the tx commits). */
export async function notifyDisputeOpened(orderId: string, customerId: string, reason: string) {
  await notifyOrderEvent({
    orderId,
    actorId: customerId,
    type: "dispute.opened",
    title: "Dispute opened — funds on hold",
    body: `The customer reported a problem: “${reason.slice(0, 160)}”. The escrow is frozen while the platform reviews. Respond with your side and any evidence — the admin rules with both stories in hand.`,
  })
}

export type MessageOutcome =
  | { ok: true; role: "CUSTOMER" | "TAILOR" | "ADMIN" }
  | { ok: false; reason: "not-found" | "resolved" | "empty" }

/**
 * Append to the evidence thread (spec 3.9 "tailor responds; both can add
 * evidence"). Membership is structural — customer, the order's tailor, or
 * an admin. The TAILOR's first message advances OPEN → TAILOR_RESPONDED
 * (conditional — two racing tabs produce one flip); afterwards messages
 * just append. Threads close on RESOLVED.
 */
export async function addDisputeMessage(
  tx: Tx,
  args: { disputeId: string; authorId: string; body: string | null; photos: string[] },
): Promise<MessageOutcome> {
  const dispute = await tx.dispute.findUnique({
    where: { id: args.disputeId },
    select: {
      id: true,
      status: true,
      order: { select: { id: true, customerId: true, tailor: { select: { userId: true } } } },
    },
  })
  if (!dispute) return { ok: false, reason: "not-found" }
  if (dispute.status === "RESOLVED") return { ok: false, reason: "resolved" }
  if ((args.body ?? "").trim().length === 0 && args.photos.length === 0) {
    return { ok: false, reason: "empty" }
  }

  let role: "CUSTOMER" | "TAILOR" | "ADMIN"
  if (args.authorId === dispute.order.customerId) role = "CUSTOMER"
  else if (args.authorId === dispute.order.tailor.userId) role = "TAILOR"
  else {
    const admin = await tx.user.findUnique({
      where: { id: args.authorId },
      select: { roles: true },
    })
    const roles = Array.isArray(admin?.roles) ? (admin?.roles as string[]) : []
    if (!roles.includes("ADMIN")) return { ok: false, reason: "not-found" }
    role = "ADMIN"
  }

  if (role === "TAILOR" && dispute.status === "OPEN") {
    // First tailor response advances the state machine — conditionally, so
    // a concurrent message from another tab can't double-flip.
    await tx.dispute.updateMany({
      where: { id: dispute.id, status: "OPEN" },
      data: { status: "TAILOR_RESPONDED" },
    })
  }

  await tx.disputeMessage.create({
    data: {
      disputeId: dispute.id,
      authorId: args.authorId,
      role,
      body: (args.body ?? "").trim() || null,
      photos: args.photos,
    },
  })

  return { ok: true, role }
}

/** Post-commit notification for a thread message — tells the other side. */
export async function notifyDisputeMessage(
  orderId: string,
  authorId: string,
  role: "CUSTOMER" | "TAILOR" | "ADMIN",
  body: string | null,
  photoCount: number,
) {
  if (role === "ADMIN") {
    // Admin notes are visible in the thread; both parties get a ping.
    await notifyOrderEvent({
      orderId,
      actorId: authorId, // not a party — both sides are notified
      type: "dispute.evidence_added",
      title: "Platform note added to your dispute",
      body: body?.slice(0, 200) ?? "The platform added a note to the dispute thread.",
    })
    return
  }
  const summary = body?.slice(0, 160) ?? (photoCount > 0 ? `${photoCount} photo(s)` : "")
  await notifyOrderEvent({
    orderId,
    actorId: authorId,
    type: role === "TAILOR" ? "dispute.responded" : "dispute.evidence_added",
    title:
      role === "TAILOR"
        ? "The tailor responded to your dispute"
        : "New evidence added to the dispute",
    body: summary
      ? `“${summary}” — open the order to see the full thread.`
      : "Open the order to see the updated dispute thread.",
  })
}

export type ReviewOutcome = { ok: true } | { ok: false; reason: "not-found" | "lost-race" }

/**
 * Admin marks the case UNDER_REVIEW (D-076). Optional bookkeeping — a
 * ruling is valid from any active state — but it freezes expectations:
 * both parties see the platform has picked the case up.
 */
export async function startDisputeReview(tx: Tx, disputeId: string): Promise<ReviewOutcome> {
  const flipped = await tx.dispute.updateMany({
    where: { id: disputeId, status: { in: ["OPEN", "TAILOR_RESPONDED"] } },
    data: { status: "UNDER_REVIEW" },
  })
  return flipped.count > 0 ? { ok: true } : { ok: false, reason: "lost-race" }
}

// ---------------------------------------------------------------------------
// The ruling (admin, D-073/D-076)
// ---------------------------------------------------------------------------

export type ResolveOutcome =
  | { ok: true; resolution: DisputeResolution; refundMinor: number | null }
  | { ok: false; reason: "not-found" | "already-resolved" | "bad-refund" | "kept-share" }

/**
 * Admin rules on a dispute. One transaction holds everything: the dispute
 * flip, the order flip, the journal, the OrderEvent and the metrics
 * recompute. The conditional dispute flip (status in active set) makes a
 * double ruling impossible.
 *
 * PARTIAL_REFUND money math (D-073):
 *   fee  = bps × max(0, subtotal − refund)   — the refunded share is
 *                                             never commissioned
 *   kept = held − refund − fee > 0           — the tailor must retain a
 *                                             positive share, else the
 *                                             case is a FULL_REFUND
 */
export async function resolveDispute(
  tx: Tx,
  args: {
    disputeId: string
    adminId: string
    resolution: DisputeResolution
    refundMinor: number | null
    note: string | null
  },
): Promise<ResolveOutcome> {
  const dispute = await tx.dispute.findUnique({
    where: { id: args.disputeId },
    select: {
      id: true,
      status: true,
      orderId: true,
      order: {
        select: {
          id: true,
          number: true,
          status: true,
          subtotalMinor: true,
          totalMinor: true,
          discountMinor: true,
          tailorId: true,
        },
      },
    },
  })
  if (!dispute) return { ok: false, reason: "not-found" }
  if (!(ACTIVE_DISPUTE_STATUSES as readonly string[]).includes(dispute.status)) {
    return { ok: false, reason: "already-resolved" }
  }

  let refundMinor: number | null = null

  if (args.resolution === "RELEASE") {
    const outcome = await completeOrderAndRelease(tx, {
      orderId: dispute.orderId,
      actorId: args.adminId,
      from: ["DISPUTED"],
      note: `Dispute ruling — released to the tailor${args.note ? `: ${args.note}` : ""}`,
    })
    if (outcome !== "released") return { ok: false, reason: "already-resolved" }
  } else if (args.resolution === "FULL_REFUND") {
    // Read the held amount BEFORE the refund drains it, so the dispute
    // row records what the customer actually got back.
    const heldBefore = await tx.ledgerEntry.aggregate({
      where: { orderId: dispute.orderId, account: "ESCROW" },
      _sum: { debitMinor: true, creditMinor: true },
    })
    const heldMinor =
      (heldBefore._sum.creditMinor ?? 0) - (heldBefore._sum.debitMinor ?? 0)
    const outcome = await refundPaidOrder(tx, {
      orderId: dispute.orderId,
      from: ["DISPUTED"],
      actorId: args.adminId,
      reason: `Dispute ruling${args.note ? ` — ${args.note}` : ""}`,
    })
    if (outcome !== "refunded") return { ok: false, reason: "already-resolved" }
    refundMinor = heldMinor
  } else if (args.resolution === "PARTIAL_REFUND") {
    const refund = args.refundMinor
    if (typeof refund !== "number" || !Number.isInteger(refund) || refund <= 0) {
      return { ok: false, reason: "bad-refund" }
    }

    // Escrow truth comes from the ledger, never the order row.
    const held = await tx.ledgerEntry.aggregate({
      where: { orderId: dispute.orderId, account: "ESCROW" },
      _sum: { debitMinor: true, creditMinor: true },
    })
    const heldMinor = (held._sum.creditMinor ?? 0) - (held._sum.debitMinor ?? 0)
    if (refund >= heldMinor) return { ok: false, reason: "bad-refund" }

    const tailor = await tx.tailorProfile.findUnique({
      where: { id: dispute.order.tailorId },
      select: { commissionBps: true },
    })
    const bps = await resolveCommissionBpsTx(tx, tailor?.commissionBps ?? null)
    const feeMinor = Math.round(
      (Math.max(0, dispute.order.subtotalMinor - refund) * bps) / 10_000,
    )
    // The coupon subsidy (D-080) is independent of the ruling: the promo
    // top-up makes the tailor whole on the kept share of the pre-discount
    // value, so the kept-share guard works on held + promo.
    const promoMinor = dispute.order.discountMinor
    const keptMinor = heldMinor + promoMinor - refund - feeMinor
    if (keptMinor <= 0) {
      // The refund would swallow the tailor's whole share — that case is
      // a FULL_REFUND ruling, not a partial.
      return { ok: false, reason: "kept-share" }
    }

    const flipped = await tx.order.updateMany({
      where: { id: dispute.orderId, status: "DISPUTED" },
      data: { status: "COMPLETED", platformFeeMinor: feeMinor },
    })
    if (flipped.count === 0) return { ok: false, reason: "already-resolved" }

    await postPartialRefund(tx, {
      orderId: dispute.orderId,
      orderNumber: dispute.order.number,
      heldMinor,
      refundMinor: refund,
      feeMinor,
      promoMinor: promoMinor > 0 ? promoMinor : undefined,
      reason: args.note ? `dispute ruling: ${args.note}` : "dispute ruling",
    })

    await tx.orderEvent.create({
      data: {
        orderId: dispute.orderId,
        status: "COMPLETED",
        actorId: args.adminId,
        note: `Dispute ruling — partial refund of ${ngn(refund)} to the customer, ${ngn(
          keptMinor,
        )} kept by the tailor, ${ngn(feeMinor)} platform fee${args.note ? `: ${args.note}` : ""}`,
      },
    })

    refundMinor = refund
  } else {
    // REDO — the tailor reworks the garment; no money moves.
    const flipped = await tx.order.updateMany({
      where: { id: dispute.orderId, status: "DISPUTED" },
      data: { status: "ADJUSTMENTS" },
    })
    if (flipped.count === 0) return { ok: false, reason: "already-resolved" }

    await tx.orderEvent.create({
      data: {
        orderId: dispute.orderId,
        status: "ADJUSTMENTS",
        actorId: args.adminId,
        note: `Dispute ruling — the tailor will rework the garment; escrow stays held until delivery is confirmed${args.note ? `: ${args.note}` : ""}`,
      },
    })
  }

  const flippedDispute = await tx.dispute.updateMany({
    where: { id: dispute.id, status: { in: [...ACTIVE_DISPUTE_STATUSES] } },
    data: {
      status: "RESOLVED",
      resolution: args.resolution,
      refundMinor,
      resolvedBy: args.adminId,
      resolvedAt: new Date(),
    },
  })
  if (flippedDispute.count === 0) return { ok: false, reason: "already-resolved" }

  // The ruling appears in the thread itself — the timeline's natural end.
  if (args.note && args.note.trim().length > 0) {
    await tx.disputeMessage.create({
      data: {
        disputeId: dispute.id,
        authorId: args.adminId,
        role: "ADMIN",
        body: `Ruling — ${resolutionLabel(args.resolution)}${refundMinor ? ` (${ngn(refundMinor)} refunded)` : ""}: ${args.note.trim()}`,
        photos: [],
      },
    })
  }

  // RELEASE / PARTIAL_REFUND end COMPLETED; FULL_REFUND ends REFUNDED —
  // all three move the completion metrics. REDO defers them to the
  // eventual delivery. recomputeTailorMetrics is safe to call in every
  // case (it just recounts from source rows).
  await recomputeTailorMetrics(dispute.order.tailorId, tx)

  return { ok: true, resolution: args.resolution, refundMinor }
}

export function resolutionLabel(resolution: DisputeResolution): string {
  switch (resolution) {
    case "FULL_REFUND":
      return "full refund to the customer"
    case "PARTIAL_REFUND":
      return "partial refund to the customer"
    case "REDO":
      return "the tailor reworks the garment"
    case "RELEASE":
      return "funds released to the tailor"
  }
}

/** Post-commit notification for the ruling — both parties (admin acted). */
export async function notifyDisputeResolved(
  orderId: string,
  adminId: string,
  resolution: DisputeResolution,
  refundMinor: number | null,
) {
  const bodies: Record<DisputeResolution, string> = {
    RELEASE:
      "The platform ruled in favour of releasing the funds. The platform fee was deducted and the tailor's balance was credited.",
    FULL_REFUND:
      "The platform ruled a full refund. The escrowed amount is being returned to your original payment method.",
    PARTIAL_REFUND: `The platform ruled a partial refund of ${ngn(
      refundMinor ?? 0,
    )} to the customer; the remainder was released to the tailor minus the platform fee.`,
    REDO: "The platform ruled that the tailor reworks the garment. Escrow stays held until the reworked delivery is confirmed.",
  }
  await notifyOrderEvent({
    orderId,
    actorId: adminId, // admin is not a party — BOTH sides are notified
    type: "dispute.resolved",
    title: `Dispute resolved — ${resolutionLabel(resolution)}`,
    body: bodies[resolution],
  })
}
