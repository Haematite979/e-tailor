"use server"

/**
 * Dev payout simulator actions (Step 13). Exist ONLY when no Paystack
 * keys are configured (isDevPayouts) — with real keys the route 404s and
 * the action refuses, so the simulator can never forge a production
 * settlement.
 *
 * Signs a Paystack-shaped transfer webhook server-side (secret never
 * reaches the client) and POSTs it to the REAL endpoint — exercising the
 * full signature-verify → conditional-flip → ledger path end to end.
 */
import { headers } from "next/headers"

import { db } from "@/lib/db"
import { signWebhook } from "@/lib/payments"
import { isDevPayouts } from "@/lib/payouts"

export type SimulatePayoutResult =
  | { ok: true }
  | { ok: false; error: string }

export async function devSimulatePayoutAction(
  reference: unknown,
  outcome: unknown,
): Promise<SimulatePayoutResult> {
  if (!isDevPayouts()) return { ok: false, error: "Simulator is dev-only." }
  if (typeof reference !== "string" || reference.length > 64) {
    return { ok: false, error: "Unknown reference." }
  }
  if (outcome !== "success" && outcome !== "failed" && outcome !== "reversed") {
    return { ok: false, error: "Unknown outcome." }
  }

  const payout = await db.payout.findUnique({
    where: { providerRef: reference },
    select: { id: true, status: true, amountMinor: true },
  })
  if (!payout) return { ok: false, error: "Unknown payout reference." }
  if (outcome !== "reversed" && payout.status !== "PROCESSING") {
    return { ok: false, error: `This payout is ${payout.status}, not in flight.` }
  }
  if (outcome === "reversed" && payout.status !== "PAID") {
    return { ok: false, error: "Only a settled payout can be reversed." }
  }

  const body = JSON.stringify({
    event:
      outcome === "success"
        ? "transfer.success"
        : outcome === "failed"
          ? "transfer.failed"
          : "transfer.reversed",
    data: {
      reference,
      amount: payout.amountMinor,
      status: outcome === "success" ? "success" : "failed",
      channel: "simulation",
    },
  })
  const signature = signWebhook(body)

  const h = await headers()
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000"
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")

  const res = await fetch(`${proto}://${host}/api/webhooks/payouts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-paystack-signature": signature },
    body,
  })
  if (!res.ok) {
    console.error("[dev-payout] webhook rejected", res.status)
    return { ok: false, error: "The webhook endpoint rejected the simulated event." }
  }
  return { ok: true }
}
