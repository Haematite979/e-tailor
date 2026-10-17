/**
 * POST /api/webhooks/paystack — the source of truth for payment state
 * (Step 9, spec 3.6/13/16).
 *
 * Safety, in order:
 * 1. signature: HMAC-SHA512 of the raw body vs x-paystack-signature,
 *    timing-safe; failure → 401 with ZERO state change
 * 2. idempotency: our reference is unique on Payment.providerRef; a
 *    Payment already SUCCESS is a 200 no-op. Concurrent duplicates race
 *    inside one transaction on a conditional update — the loser no-ops,
 *    so a journal can never be posted twice
 * 3. amount: the webhook's amount must equal the recorded Payment amount;
 *    mismatch → flagged (audit), no posting, no state change
 * 4. order-level guard: a second SUCCESS deposit for an order that is
 *    already PAID_ESCROW is recorded + flagged for refund — money moved
 *    twice at the provider, the ledger must not
 *
 * All state changes (Payment → SUCCESS, ledger journal, order status,
 * OrderEvent, audit row) commit in ONE transaction.
 */
import { timingSafeEqual } from "node:crypto"
import { NextResponse } from "next/server"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { postEscrowDeposit } from "@/lib/ledger"
import { signWebhook } from "@/lib/payments"
import { notifyOrderEvent } from "@/lib/notify"
import type { OrderStatus } from "@prisma/client"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// Step 10 (D-043): escrow funding only follows the tailor's acceptance.
// A late charge on a cancelled/expired/quoted order falls through to the
// duplicate-deposit guard: recorded, flagged for refund, never posted.
const PRE_PAID: readonly OrderStatus[] = ["ACCEPTED"]

function signatureOk(rawBody: string, header: string | null): boolean {
  if (!header) return false
  const expected = signWebhook(rawBody)
  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(header, "utf8")
  if (a.length !== b.length) return false // timingSafeEqual throws otherwise
  return timingSafeEqual(a, b)
}

interface PaystackChargeEvent {
  event?: string
  data?: { reference?: string; amount?: number; status?: string }
}

export async function POST(request: Request) {
  const rawBody = await request.text()

  if (!signatureOk(rawBody, request.headers.get("x-paystack-signature"))) {
    console.warn("[webhook] rejected: bad signature")
    return NextResponse.json({ error: "invalid signature" }, { status: 401 })
  }

  let event: PaystackChargeEvent
  try {
    event = JSON.parse(rawBody) as PaystackChargeEvent
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 })
  }

  // Only charge events post or settle money. Transfer/refund events
  // belong to Steps 13/14.
  if (event.event !== "charge.success" && event.event !== "charge.failed") {
    return NextResponse.json({ received: true })
  }

  const reference = event.data?.reference
  const amount = event.data?.amount
  if (!reference || typeof amount !== "number") {
    return NextResponse.json({ error: "missing fields" }, { status: 400 })
  }

  const payment = await db.payment.findUnique({
    where: { providerRef: reference },
    select: {
      id: true,
      orderId: true,
      amountMinor: true,
      status: true,
      kind: true,
      order: {
        select: {
          number: true,
          status: true,
          customerId: true,
          totalMinor: true,
        },
      },
    },
  })
  if (!payment) {
    // Unknown reference: acknowledge (so the provider stops retrying) but
    // never create state from an unverifiable claim.
    console.warn(`[webhook] unknown reference ${reference} — ignored`)
    return NextResponse.json({ received: true })
  }
  if (payment.status === "SUCCESS") {
    return NextResponse.json({ received: true }) // idempotent replay
  }
  if (payment.kind !== "ESCROW_DEPOSIT") {
    return NextResponse.json({ received: true }) // later payment kinds
  }

  if (event.event === "charge.failed") {
    // Provider-reported failure: record it; no ledger, no order change.
    // A late failure for an already-processed payment no-ops (the
    // conditional update matches PENDING only).
    await db.payment.updateMany({
      where: { id: payment.id, status: "PENDING" },
      data: { status: "FAILED" },
    })
    return NextResponse.json({ received: true })
  }

  if (amount !== payment.amountMinor) {
    // Amount mismatch: flag for reconciliation; no posting, no state move.
    console.error(
      `[webhook] AMOUNT MISMATCH ref=${reference} expected=${payment.amountMinor} got=${amount}`,
    )
    await logAudit(payment.order.customerId, "payment.amount_mismatch", `payment:${payment.id}`, {
      reference,
      expectedMinor: payment.amountMinor,
      receivedMinor: amount,
      orderNumber: payment.order.number,
      flagged: true,
    })
    return NextResponse.json({ received: true })
  }

  try {
    const outcome = await db.$transaction(async (tx) => {
      // Conditional update = the idempotency gate under concurrency:
      // exactly one caller flips PENDING → SUCCESS and posts.
      const flipped = await tx.payment.updateMany({
        where: { id: payment.id, status: "PENDING" },
        data: { status: "SUCCESS" },
      })
      if (flipped.count === 0) return "already-processed" as const

      const alreadyPaid = await tx.payment.findFirst({
        where: {
          orderId: payment.orderId,
          kind: "ESCROW_DEPOSIT",
          status: "SUCCESS",
          NOT: { id: payment.id },
        },
        select: { id: true },
      })

      if (alreadyPaid || !PRE_PAID.includes(payment.order.status)) {
        // Duplicate deposit (or a late charge on a refunded/cancelled
        // order): the money moved at the provider — record the success but
        // never double-post the ledger or rewind the order status.
        return "duplicate-deposit" as const
      }

      await postEscrowDeposit(tx, {
        orderId: payment.orderId,
        orderNumber: payment.order.number,
        amountMinor: payment.amountMinor,
      })

      await tx.order.update({
        where: { id: payment.orderId },
        data: { status: "PAID_ESCROW" },
      })

      await tx.orderEvent.create({
        data: {
          orderId: payment.orderId,
          status: "PAID_ESCROW",
          actorId: payment.order.customerId,
          note: "Escrow funded — funds held by the platform until delivery is confirmed",
        },
      })

      return "posted" as const
    })

    if (outcome === "duplicate-deposit") {
      await logAudit(
        payment.order.customerId,
        "payment.duplicate_deposit",
        `payment:${payment.id}`,
        {
          reference,
          orderNumber: payment.order.number,
          orderStatus: payment.order.status,
          action: "flagged for refund (Step 14)",
        },
      )
      console.error(`[webhook] duplicate deposit flagged ref=${reference}`)
    } else if (outcome === "posted") {
      await logAudit(
        payment.order.customerId,
        "payment.escrow_deposit",
        `payment:${payment.id}`,
        {
          reference,
          orderNumber: payment.order.number,
          amountMinor: payment.amountMinor,
        },
      )
      // Step 11: "payment received" to the tailor (the payer is the
      // actor; the counterparty gets notified).
      await notifyOrderEvent({
        orderId: payment.orderId,
        actorId: payment.order.customerId,
        type: "order.paid",
        title: `Payment received — ${payment.order.number}`,
        body: "The escrow is funded. You can start the work now.",
      })
    }
  } catch (err) {
    console.error("[webhook] processing error", err)
    // 500 → the provider retries; the conditional update keeps retries safe.
    return NextResponse.json({ error: "processing failed" }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}
