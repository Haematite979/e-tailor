"use server"

/**
 * Admin order actions (Step 15, D-083, spec 3.12 "Orders and escrow
 * ledger" + the recorded debt: non-dispute admin refunds).
 *
 * The refund reuses `refundPaidOrder` — the same orchestrator the
 * cancellation matrix and dispute rulings use — restricted to the five
 * PRE-delivery paid statuses:
 *
 *   PAID_ESCROW / IN_PROGRESS / READY_FOR_FITTING / ADJUSTMENTS /
 *   READY_FOR_DELIVERY
 *
 * DELIVERED is deliberately excluded (the customer's confirm window and
 * the dispute path own that state), and DISPUTED belongs to the disputes
 * console. `from` was parameterised for exactly this in Step 14.
 */
import { revalidatePath } from "next/cache"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { requireAdminGate } from "@/lib/admin-gate"
import { rateLimit } from "@/lib/rate-limit"
import { refundPaidOrder, PRE_DELIVERY_REFUNDABLE } from "@/lib/order-flow"
import { notifyOrderEvent } from "@/lib/notify"
import type { OrderStatus } from "@prisma/client"

export type AdminOrderResult = { ok: true } | { ok: false; error: string }

export async function adminRefundOrderAction(orderId: unknown, reason: unknown): Promise<AdminOrderResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  const note = typeof reason === "string" ? reason.trim().slice(0, 300) : ""
  if (note.length < 3) {
    return { ok: false, error: "Give the customer a reason (min 3 characters)." }
  }

  const limited = rateLimit(`admin-refund:${gate.userId}`, 10, 60_000)
  if (!limited.ok) return { ok: false, error: `Too many actions — retry in ${limited.retryAfterSec}s.` }

  const order = await db.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      number: true,
      status: true,
      tailor: { select: { slug: true, businessName: true } },
    },
  })
  if (!order) return { ok: false, error: "Order not found." }
  if (order.status === "DELIVERED") {
    return {
      ok: false,
      error: "Delivered orders are in the customer's confirm window — the disputes console owns refunds there.",
    }
  }
  if (order.status === "DISPUTED") {
    return { ok: false, error: "This order is disputed — rule on it in the disputes console." }
  }

  try {
    const outcome = await db.$transaction((tx) =>
      refundPaidOrder(tx, {
        orderId: order.id,
        from: PRE_DELIVERY_REFUNDABLE,
        actorId: gate.userId,
        reason: `administrator decision: ${note}`,
      }),
    )
    if (outcome === "already-refunded") return { ok: false, error: "This order is already refunded." }
    if (outcome === "not-refundable") {
      return {
        ok: false,
        error: "Only paid, pre-delivery orders can be refunded this way (unpaid ones are simply cancelled).",
      }
    }

    await logAudit(gate.userId, "admin.order.refund", `order:${order.id}`, {
      orderNumber: order.number,
      reason: note,
      statusBefore: order.status,
    })
    // refundPaidOrder writes its own event; the counterparty notification
    // mirrors what the customer-side cancellation sends (orders category).
    await notifyOrderEvent({
      orderId: order.id,
      actorId: gate.userId,
      type: "order.refunded",
      title: `Order ${order.number} refunded`,
      body: `An administrator refunded this order — ${note}. The money is on its way back from escrow.`,
    })

    revalidatePath("/admin/orders")
    revalidatePath(`/admin/orders/${order.id}`)
    revalidatePath("/admin")
    revalidatePath("/admin/ledger")
    revalidatePath("/account/orders")
    revalidatePath(`/account/orders/${order.id}`)
    revalidatePath("/studio/orders")
    revalidatePath(`/studio/orders/${order.id}`)
    if (order.tailor.slug) revalidatePath(`/tailors/${order.tailor.slug}`)
    return { ok: true }
  } catch (err) {
    console.error("[admin] refund failed", err)
    return { ok: false, error: "The refund failed — nothing was moved. Try again." }
  }
}
