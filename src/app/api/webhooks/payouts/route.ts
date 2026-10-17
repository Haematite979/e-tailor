/**
 * POST /api/webhooks/payouts — the source of truth for payout state
 * (Step 13, spec 3.6/13/16). Mirrors the charge webhook's safety ladder:
 *
 * 1. signature: HMAC-SHA512 of the raw body vs x-paystack-signature,
 *    timing-safe; failure → 401 with ZERO state change. Paystack signs
 *    transfer events with the same secret as charge events, so the
 *    signing key is shared (src/lib/payments.ts webhookSecret).
 * 2. idempotency: our transfer reference is unique on Payout.providerRef;
 *    every flip is a conditional updateMany — a replayed or concurrently
 *    duplicated webhook can never post a journal twice
 * 3. amount: the webhook's amount must equal the recorded payout amount;
 *    mismatch → flagged (audit), no posting, no state change
 *
 * Events: transfer.success → PAID (money left), transfer.failed → FAILED
 * (reservation reversed, retry policy applies), transfer.reversed → a
 * settled transfer clawed back (net journal returns the money).
 */
import { timingSafeEqual } from "node:crypto"
import { NextResponse } from "next/server"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { signWebhook } from "@/lib/payments"
import { getSystemActorId } from "@/lib/system-actor"
import {
  clawbackPayout,
  failPayout,
  settlePayout,
} from "@/lib/payout-flow"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function signatureOk(rawBody: string, header: string | null): boolean {
  if (!header) return false
  const expected = signWebhook(rawBody)
  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(header, "utf8")
  if (a.length !== b.length) return false // timingSafeEqual throws otherwise
  return timingSafeEqual(a, b)
}

interface PaystackTransferEvent {
  event?: string
  data?: { reference?: string; amount?: number; status?: string }
}

export async function POST(request: Request) {
  const rawBody = await request.text()

  if (!signatureOk(rawBody, request.headers.get("x-paystack-signature"))) {
    console.warn("[payout-webhook] rejected: bad signature")
    return NextResponse.json({ error: "invalid signature" }, { status: 401 })
  }

  let event: PaystackTransferEvent
  try {
    event = JSON.parse(rawBody) as PaystackTransferEvent
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 })
  }

  if (
    event.event !== "transfer.success" &&
    event.event !== "transfer.failed" &&
    event.event !== "transfer.reversed"
  ) {
    return NextResponse.json({ received: true })
  }

  const reference = event.data?.reference
  const amount = event.data?.amount
  if (!reference || typeof amount !== "number") {
    return NextResponse.json({ error: "missing fields" }, { status: 400 })
  }

  const payout = await db.payout.findUnique({
    where: { providerRef: reference },
    select: {
      id: true,
      amountMinor: true,
      status: true,
      tailor: { select: { userId: true } },
    },
  })
  if (!payout) {
    // Unknown reference: acknowledge (stop provider retries) but never
    // create state from an unverifiable claim.
    console.warn(`[payout-webhook] unknown reference ${reference} — ignored`)
    return NextResponse.json({ received: true })
  }

  if (amount !== payout.amountMinor) {
    console.error(
      `[payout-webhook] AMOUNT MISMATCH ref=${reference} expected=${payout.amountMinor} got=${amount}`,
    )
    await logAudit(await getSystemActorId(), "payout.amount_mismatch", `payout:${payout.id}`, {
      reference,
      expectedMinor: payout.amountMinor,
      receivedMinor: amount,
      flagged: true,
    })
    return NextResponse.json({ received: true })
  }

  // The webhook's own view of the transfer is informational; our state
  // machine flips conditionally, so replays no-op. Audits land under the
  // system service identity (actorId is a real FK).
  const actorId = await getSystemActorId()
  try {
    if (event.event === "transfer.success") {
      await settlePayout(payout.id, actorId)
    } else if (event.event === "transfer.failed") {
      await failPayout(payout.id, actorId, "provider reported the transfer failed")
    } else {
      await clawbackPayout(payout.id, actorId)
    }
  } catch (err) {
    console.error("[payout-webhook] processing error", err)
    // 500 → the provider retries; conditional flips keep retries safe.
    return NextResponse.json({ error: "processing failed" }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}
