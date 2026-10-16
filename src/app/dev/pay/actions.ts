"use server"

/**
 * Dev simulator actions (Step 9). These exist ONLY when no Paystack keys
 * are configured (isDevPayments) — with real keys the route 404s and the
 * action refuses, so the simulator can never forge a production payment.
 *
 * The simulator signs a Paystack-shaped webhook server-side (secret never
 * reaches the client) and POSTs it to the REAL endpoint — exercising the
 * full signature-verify → idempotency → ledger path end to end.
 */
import { headers } from "next/headers"

import { db } from "@/lib/db"
import { isDevPayments, signWebhook } from "@/lib/payments"

export type SimulateResult =
  | { ok: true; redirect: string }
  | { ok: false; error: string }

export async function devSimulatePaymentAction(
  reference: unknown,
  outcome: unknown,
): Promise<SimulateResult> {
  if (!isDevPayments()) return { ok: false, error: "Simulator is dev-only." }
  if (typeof reference !== "string" || reference.length > 64) {
    return { ok: false, error: "Unknown reference." }
  }
  if (outcome !== "success" && outcome !== "failed") {
    return { ok: false, error: "Unknown outcome." }
  }

  const payment = await db.payment.findUnique({
    where: { providerRef: reference },
    select: {
      id: true,
      status: true,
      amountMinor: true,
      orderId: true,
      order: { select: { id: true } },
    },
  })
  if (!payment) return { ok: false, error: "Unknown payment reference." }
  if (payment.status !== "PENDING") {
    return { ok: true, redirect: `/account/orders/${payment.order.id}` }
  }

  const body = JSON.stringify({
    event: outcome === "success" ? "charge.success" : "charge.failed",
    data: {
      reference,
      amount: payment.amountMinor,
      status: outcome === "success" ? "success" : "failed",
      channel: "simulation",
    },
  })
  const signature = signWebhook(body)

  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000"
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")

  const res = await fetch(`${proto}://${host}/api/webhooks/paystack`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-paystack-signature": signature },
    body,
  })
  if (!res.ok) {
    console.error("[dev-pay] webhook rejected", res.status)
    return { ok: false, error: "The webhook endpoint rejected the simulated event." }
  }

  // Success rides the callback URL; failure returns to the order page so
  // the ?paid=1 banner never lies.
  return {
    ok: true,
    redirect:
      outcome === "success"
        ? `/account/orders/${payment.order.id}?paid=1`
        : `/account/orders/${payment.order.id}`,
  }
}
