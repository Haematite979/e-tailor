"use server"

/**
 * Escrow payment initiation (Step 9, spec 3.6).
 *
 * Trust rules (Sections 5/13/17):
 * - the amount is NEVER taken from the client — it is re-read from the
 *   order row (itself frozen at placement) inside the ownership query
 * - ownership is structural: customerId in the WHERE clause
 * - payment is allowed on REQUESTED/QUOTED/ACCEPTED (approved 2A: the
 *   accept-gate tightens to ACCEPTED-only in Step 10; money safety is
 *   unaffected either way — funds go to the platform escrow account,
 *   never the tailor, and decline/cancel run the refund path)
 * - every initiation mints a fresh unique reference (Paystack rejects
 *   duplicate references on initialize); the webhook's order-level guard
 *   makes any double-completion safe
 * - rate limited per user (10/min) against row spam
 */
import { headers } from "next/headers"
import { revalidatePath } from "next/cache"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/rbac"
import { rateLimit } from "@/lib/rate-limit"
import { getPaymentProvider, newPaymentReference } from "@/lib/payments"
import type { OrderStatus } from "@prisma/client"

export type InitiatePaymentResult =
  | { ok: true; authorizationUrl: string }
  | { ok: false; error: string }

const PAYABLE: readonly OrderStatus[] = ["REQUESTED", "QUOTED", "ACCEPTED"]

async function absoluteOrigin(): Promise<string> {
  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000"
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")
  return `${proto}://${host}`
}

export async function initiateEscrowPaymentAction(orderId: unknown): Promise<InitiatePaymentResult> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }

  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`pay:${user.id}`, 10, 60_000)
  if (!limited.ok) {
    return { ok: false, error: "Too many payment attempts — wait a minute and try again." }
  }

  // Ownership + amount re-read in one query (never from the client).
  const order = await db.order.findFirst({
    where: { id: orderId, customerId: user.id },
    select: {
      id: true,
      number: true,
      status: true,
      totalMinor: true,
      currency: true,
      payments: {
        where: { kind: "ESCROW_DEPOSIT", status: "SUCCESS" },
        select: { id: true },
      },
    },
  })
  if (!order) return { ok: false, error: "That order isn't yours anymore." }

  if (order.payments.length > 0) {
    return { ok: false, error: "This order is already paid into escrow." }
  }
  if (!PAYABLE.includes(order.status)) {
    return { ok: false, error: "This order can't be paid right now." }
  }
  if (order.totalMinor <= 0) {
    return { ok: false, error: "Nothing to pay on this order." }
  }

  const provider = getPaymentProvider()
  const reference = newPaymentReference()
  const origin = await absoluteOrigin()
  const callbackUrl = `${origin}/account/orders/${order.id}?paid=1`

  const email =
    user.email ??
    `${(user.phone ?? "customer").replace(/[^\w.+@-]/g, "")}@customers.etailor.app`

  // Persist the intent BEFORE redirecting out — the webhook keys on it.
  await db.payment.create({
    data: {
      orderId: order.id,
      provider: provider.name,
      providerRef: reference,
      amountMinor: order.totalMinor,
      kind: "ESCROW_DEPOSIT",
      status: "PENDING",
    },
  })

  let authorizationUrl: string
  try {
    ;({ authorizationUrl } = await provider.initializePayment({
      reference,
      amountMinor: order.totalMinor,
      currency: order.currency,
      email,
      callbackUrl,
    }))
  } catch (err) {
    console.error("[pay] initialize failed", err)
    return { ok: false, error: "Couldn't reach the payment provider — try again." }
  }

  await logAudit(user.id, "payment.initiate", `order:${order.id}`, {
    reference,
    orderNumber: order.number,
    provider: provider.name,
    amountMinor: order.totalMinor,
  })

  revalidatePath(`/account/orders/${order.id}`)
  return { ok: true, authorizationUrl }
}
