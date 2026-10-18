"use server"

/**
 * Customer-side order lifecycle actions (Step 10, spec 3.5/5/13).
 *
 * Same trust rules as the tailor side: structural ownership in every
 * WHERE clause (customerId), conditional status flips, one OrderEvent per
 * change inside the transaction, audit row after, per-user rate limit.
 * The two money-touching paths (confirm delivery → release, cancel a paid
 * order → refund) delegate to the Step 10 orchestrators in
 * src/lib/order-flow.ts so the ledger rules live in exactly one place.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/rbac"
import { rateLimit } from "@/lib/rate-limit"
import {
  adjustmentsUsed,
  completeOrderAndRelease,
  refundPaidOrder,
  revisionsIncluded,
} from "@/lib/order-flow"
import { recomputeTailorMetrics } from "@/lib/performance"
import { notifyOrderEvent } from "@/lib/notify"

export type ActionResult = { ok: true } | { ok: false; error: string }

function revalidateOrder(orderId: string) {
  revalidatePath(`/account/orders/${orderId}`)
  revalidatePath(`/account/orders`)
  revalidatePath(`/studio/orders`)
  revalidatePath(`/studio/orders/${orderId}`)
  revalidatePath(`/studio`)
}

// ---------------------------------------------------------------------------
// Respond to the tailor's counter-offer
// ---------------------------------------------------------------------------

export async function respondToQuoteAction(orderId: unknown, accept: unknown): Promise<ActionResult> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  if (typeof accept !== "boolean") return { ok: false, error: "Unknown choice." }

  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`orderflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const outcome = await db.$transaction(async (tx) => {
    const order = await tx.order.findFirst({
      where: { id: orderId, customerId: user.id },
      select: {
        id: true,
        number: true,
        status: true,
        subtotalMinor: true,
        deliveryFeeMinor: true,
        totalMinor: true,
        discountMinor: true,
      },
    })
    if (!order) return { ok: false as const, error: "That order isn't yours." }
    if (order.status !== "QUOTED") {
      return { ok: false as const, error: "There's no counter-offer waiting on you." }
    }

    const quote = await tx.quote.findFirst({
      where: { orderId: order.id, status: "PENDING" },
      orderBy: { createdAt: "desc" },
      select: { id: true, amountMinor: true, turnaroundDays: true },
    })
    if (!quote) {
      return { ok: false as const, error: "There's no counter-offer waiting on you." }
    }

    const flipped = await tx.order.updateMany({
      where: { id: order.id, status: "QUOTED" },
      data: accept
        ? {
            status: "ACCEPTED",
            deliveryFeeMinor: Math.max(0, quote.amountMinor - order.subtotalMinor),
            totalMinor: quote.amountMinor,
            dueDate: new Date(Date.now() + quote.turnaroundDays * 24 * 3600_000),
          }
        : { status: "REQUESTED" },
    })
    if (flipped.count === 0) return { ok: false as const, error: "The order just changed — reload." }

    await tx.quote.update({
      where: { id: quote.id },
      data: { status: accept ? "ACCEPTED" : "DECLINED" },
    })

    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        status: accept ? "ACCEPTED" : "REQUESTED",
        actorId: user.id,
        note: accept
          ? "Counter-offer accepted — the new total and due date apply. Pay into escrow next."
          : "Counter-offer declined — back to the original request",
      },
    })
    return { ok: true as const }
  })

  if (!outcome.ok) return outcome
  await logAudit(user.id, accept ? "order.quote_accept" : "order.quote_decline", `order:${orderId}`, {})
  await notifyOrderEvent({
    orderId,
    actorId: user.id,
    type: "order.status",
    title: accept ? "Counter-offer accepted — awaiting escrow payment" : "Counter-offer declined — back to the request",
    body: accept
      ? "The customer accepted the new total and due date. Work starts once payment lands in escrow."
      : "The customer declined the counter-offer — the original request stands.",
  })
  revalidateOrder(orderId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Fitting response (approve / request changes)
// ---------------------------------------------------------------------------

const fittingSchema = z.object({
  approved: z.boolean(),
  note: z.string().trim().max(500).optional(),
})

export async function fittingResponseAction(orderId: unknown, input: unknown): Promise<ActionResult> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`orderflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const parsed = fittingSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const { approved, note } = parsed.data

  const outcome = await db.$transaction(async (tx) => {
    const order = await tx.order.findFirst({
      where: { id: orderId, customerId: user.id },
      select: { id: true, number: true, status: true },
    })
    if (!order) return { ok: false as const, error: "That order isn't yours." }
    if (order.status !== "READY_FOR_FITTING") {
      return { ok: false as const, error: "This order isn't waiting on a fitting." }
    }

    if (!approved) {
      // Revision guard: included rounds come from the listings (spec 3.5).
      const included = await revisionsIncluded(tx, order.id)
      const used = await adjustmentsUsed(tx, order.id)
      if (used >= included) {
        return {
          ok: false as const,
          error: `All ${included} included adjustment round${included === 1 ? "" : "s"} have been used — agree on extras with the tailor, or open a dispute if you can't.`,
        }
      }
    }

    const to = approved ? "IN_PROGRESS" : "ADJUSTMENTS"
    const flipped = await tx.order.updateMany({
      where: { id: order.id, status: "READY_FOR_FITTING" },
      data: { status: to },
    })
    if (flipped.count === 0) return { ok: false as const, error: "The order just changed — reload." }

    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        status: to,
        actorId: user.id,
        note: approved
          ? note?.trim()
            ? `Fitting approved — ${note.trim()}`
            : "Fitting approved — the tailor continues the work"
          : note?.trim()
            ? `Adjustments requested — ${note.trim()}`
            : "Adjustments requested at the fitting",
      },
    })
    return { ok: true as const, to }
  })

  if (!outcome.ok) return outcome
  await logAudit(user.id, "order.fitting_response", `order:${orderId}`, {
    approved,
    to: outcome.to,
  })
  await notifyOrderEvent({
    orderId,
    actorId: user.id,
    type: "order.status",
    title: approved ? "Fitting approved — work continues" : "Adjustments requested",
    body: approved
      ? "The customer approved the fitting — continue the work."
      : "The customer asked for adjustments at the fitting — see their note on the order page.",
  })
  revalidateOrder(orderId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Confirm delivery → COMPLETED + escrow release
// ---------------------------------------------------------------------------

export async function confirmDeliveryAction(orderId: unknown): Promise<ActionResult> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`orderflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const outcome = await db.$transaction(async (tx) => {
    const order = await tx.order.findFirst({
      where: { id: orderId, customerId: user.id },
      select: { id: true, number: true, status: true },
    })
    if (!order) return { ok: false as const, error: "That order isn't yours." }
    if (order.status === "COMPLETED") return { ok: true as const }
    if (order.status !== "DELIVERED") {
      return { ok: false as const, error: "This order hasn't been marked delivered yet." }
    }
    const res = await completeOrderAndRelease(tx, {
      orderId: order.id,
      actorId: user.id,
      note: "Delivery confirmed by the customer — escrow released to the tailor",
    })
    if (res === "not-delivered") return { ok: false as const, error: "The order just changed — reload." }
    return { ok: true as const }
  })

  if (!outcome.ok) return outcome
  await logAudit(user.id, "order.confirm_delivery", `order:${orderId}`, {})
  await notifyOrderEvent({
    orderId,
    actorId: user.id,
    type: "order.completed",
    title: "Order completed — escrow released",
    body: "The customer confirmed delivery. The platform fee was deducted and your balance was credited.",
  })
  revalidateOrder(orderId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Cancel (cancellation matrix, spec Section 5)
// ---------------------------------------------------------------------------

const cancelSchema = z.object({ reason: z.string().trim().min(3, "Tell the tailor why.").max(500) })

export async function cancelOrderAction(orderId: unknown, input: unknown): Promise<ActionResult> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`orderflow:${user.id}`, 10, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const parsed = cancelSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const { reason } = parsed.data

  const outcome = await db.$transaction(async (tx) => {
    const order = await tx.order.findFirst({
      where: { id: orderId, customerId: user.id },
      select: { id: true, number: true, status: true, tailorId: true },
    })
    if (!order) return { ok: false as const, error: "That order isn't yours." }

    if (order.status === "PAID_ESCROW") {
      // Accepted + paid, work not started → full refund out of escrow.
      // The provider-side refund transfer executes with Step 14's refund
      // tooling; the ledger + status move now (D-047).
      const res = await refundPaidOrder(tx, {
        orderId: order.id,
        from: ["PAID_ESCROW"],
        actorId: user.id,
        reason: `cancelled before work started — ${reason}`,
      })
      if (res === "not-refundable") {
        return { ok: false as const, error: "The order just changed — reload." }
      }
      return { ok: true as const, mode: "REFUNDED" as const }
    }

    if (order.status === "REQUESTED" || order.status === "QUOTED" || order.status === "ACCEPTED") {
      const flipped = await tx.order.updateMany({
        where: { id: order.id, status: order.status },
        data: { status: "CANCELLED" },
      })
      if (flipped.count === 0) return { ok: false as const, error: "The order just changed — reload." }
      await tx.orderEvent.create({
        data: {
          orderId: order.id,
          status: "CANCELLED",
          actorId: user.id,
          note: `Cancelled by the customer — ${reason}`,
        },
      })
      // Terminal non-completion for the tailor's metrics (Step 12).
      await recomputeTailorMetrics(order.tailorId, tx)
      return { ok: true as const, mode: "CANCELLED" as const }
    }

    return {
      ok: false as const,
      error:
        "Work has started on this order — cancellation is handled through a dispute so the work done so far is paid fairly.",
    }
  })

  if (!outcome.ok) return outcome
  await logAudit(user.id, "order.cancel", `order:${orderId}`, {
    mode: outcome.mode,
    reason,
  })
  await notifyOrderEvent({
    orderId,
    actorId: user.id,
    type: outcome.mode === "REFUNDED" ? "order.refunded" : "order.cancelled",
    title:
      outcome.mode === "REFUNDED"
        ? "Order cancelled — refund issued"
        : "Order cancelled",
    body:
      outcome.mode === "REFUNDED"
        ? "The customer cancelled before work started. The full escrow amount was refunded to their payment method."
        : "The customer cancelled before payment — nothing was charged.",
  })
  revalidateOrder(orderId)
  return { ok: true }
}
