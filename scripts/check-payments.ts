/**
 * Step 9 verification — the escrow ledger and webhook handling are the
 * most safety-critical code in the build (spec 17), so this exercises
 * them adversarially against the RUNNING dev server's real endpoint:
 *
 *   1. forged signature          → 401, zero state change
 *   2. unknown reference         → 200 no-op, no rows created
 *   3. amount tampered           → flagged (audit), no posting, PENDING kept
 *   4. happy path                → SUCCESS + journal + PAID_ESCROW + event
 *   5. duplicate webhook replay  → idempotent: still exactly one journal
 *   6. second deposit (paid twice at provider) → SUCCESS but NO second
 *      journal, order status untouched, duplicate flagged for refund
 *   7. provider-reported failure → payment FAILED, order untouched
 *   8. library invariants        → unbalanced journals throw; release/refund
 *      wrappers balance; ledger always balances globally
 *
 * Fixtures are created and cleaned up inside this script. Run with the
 * dev server up: bun scripts/check-payments.ts
 */
import { createHmac } from "node:crypto"

import { db } from "../src/lib/db"
import {
  accountBalanceMinor,
  ledgerBalances,
  orderEscrowHeldMinor,
  postEscrowRelease,
  postFullRefund,
  postJournal,
} from "../src/lib/ledger"

const WEBHOOK_URL = "http://localhost:3000/api/webhooks/paystack"
const DEV_SECRET = process.env.DEV_WEBHOOK_SECRET ?? "dev-webhook-secret"

function sign(body: string, secret = DEV_SECRET): string {
  return createHmac("sha512", secret).update(body).digest("hex")
}

async function postWebhook(payload: unknown, secret = DEV_SECRET): Promise<Response> {
  const body = JSON.stringify(payload)
  return fetch(WEBHOOK_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-paystack-signature": sign(body, secret) },
    body,
  })
}

function chargeEvent(reference: string, amountMinor: number, status = "success") {
  return { event: status === "success" ? "charge.success" : "charge.failed", data: { reference, amount: amountMinor, status } }
}

let passed = 0
let failed = 0
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passed++
    console.log(`  PASS  ${name}`)
  } else {
    failed++
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`)
  }
}

async function main() {
  const customer = await db.user.findFirst({ where: { phone: { not: null } }, select: { id: true, phone: true } })
  const tailor = await db.tailorProfile.findFirst({ select: { id: true } })
  if (!customer || !tailor) throw new Error("seed data missing (customer/tailor)")

  const testStarted = new Date()
  const mkOrder = async (number: string, totalMinor: number) =>
    db.order.create({
      data: {
        number,
        customerId: customer.id,
        tailorId: tailor.id,
        status: "REQUESTED",
        subtotalMinor: totalMinor,
        totalMinor,
        currency: "NGN",
        fulfilment: "PICKUP",
      },
    })
  const mkPayment = (orderId: string, reference: string, amountMinor: number) =>
    db.payment.create({
      data: {
        orderId,
        provider: "dev-sim",
        providerRef: reference,
        amountMinor,
        kind: "ESCROW_DEPOSIT",
        status: "PENDING",
      },
    })

  const orderA = await mkOrder("ET-TESTPAY-A", 20_000)
  const orderB = await mkOrder("ET-TESTPAY-B", 15_000)
  const payA1 = await mkPayment(orderA.id, "ETP-TEST-A1", 20_000)
  const payA2 = await mkPayment(orderA.id, "ETP-TEST-A2", 20_000)
  const payB1 = await mkPayment(orderB.id, "ETP-TEST-B1", 15_000)

  try {
    console.log("\n1) forged signature")
    let res = await postWebhook(chargeEvent("ETP-TEST-A1", 20_000), "wrong-secret")
    check("401 on bad signature", res.status === 401, `got ${res.status}`)
    let p = await db.payment.findUniqueOrThrow({ where: { id: payA1.id } })
    check("payment untouched", p.status === "PENDING")

    console.log("\n2) unknown reference")
    res = await postWebhook(chargeEvent("ETP-TEST-NOPE", 20_000))
    check("200 acknowledged", res.status === 200, `got ${res.status}`)
    check("no payment created", (await db.payment.count({ where: { providerRef: "ETP-TEST-NOPE" } })) === 0)

    console.log("\n3) tampered amount")
    res = await postWebhook(chargeEvent("ETP-TEST-A1", 20_100))
    check("200 acknowledged", res.status === 200, `got ${res.status}`)
    p = await db.payment.findUniqueOrThrow({ where: { id: payA1.id } })
    check("payment stays PENDING", p.status === "PENDING")
    check("no ledger posted", (await db.ledgerEntry.count({ where: { orderId: orderA.id } })) === 0)
    const flagged = await db.auditLog.findFirst({
      where: { actorId: customer.id, action: "payment.amount_mismatch", createdAt: { gte: testStarted } },
    })
    check("mismatch flagged in audit", flagged !== null)

    console.log("\n4) happy path")
    res = await postWebhook(chargeEvent("ETP-TEST-A1", 20_000))
    check("200 acknowledged", res.status === 200, `got ${res.status}`)
    p = await db.payment.findUniqueOrThrow({ where: { id: payA1.id } })
    check("payment SUCCESS", p.status === "SUCCESS")
    const entriesA = await db.ledgerEntry.findMany({ where: { orderId: orderA.id } })
    check("journal posted (2 lines)", entriesA.length === 2, `got ${entriesA.length}`)
    const cash = entriesA.find((e) => e.account === "CASH")
    const escrow = entriesA.find((e) => e.account === "ESCROW")
    check("DR CASH 20000", cash?.debitMinor === 20_000 && cash.creditMinor === 0)
    check("CR ESCROW 20000", escrow?.creditMinor === 20_000 && escrow.debitMinor === 0)
    const orderAafter = await db.order.findUniqueOrThrow({ where: { id: orderA.id } })
    check("order PAID_ESCROW", orderAafter.status === "PAID_ESCROW")
    check(
      "OrderEvent written",
      (await db.orderEvent.count({ where: { orderId: orderA.id, status: "PAID_ESCROW" } })) === 1,
    )
    check("escrow held = 20000", (await orderEscrowHeldMinor(orderA.id)) === 20_000)

    console.log("\n5) duplicate replay")
    res = await postWebhook(chargeEvent("ETP-TEST-A1", 20_000))
    check("200 acknowledged", res.status === 200, `got ${res.status}`)
    check(
      "still exactly one journal",
      (await db.ledgerEntry.count({ where: { orderId: orderA.id } })) === 2,
    )
    check(
      "still one PAID_ESCROW event",
      (await db.orderEvent.count({ where: { orderId: orderA.id, status: "PAID_ESCROW" } })) === 1,
    )

    console.log("\n6) double deposit at provider (order-level guard)")
    res = await postWebhook(chargeEvent("ETP-TEST-A2", 20_000))
    check("200 acknowledged", res.status === 200, `got ${res.status}`)
    p = await db.payment.findUniqueOrThrow({ where: { id: payA2.id } })
    check("second payment recorded SUCCESS", p.status === "SUCCESS")
    check(
      "NO second journal",
      (await db.ledgerEntry.count({ where: { orderId: orderA.id } })) === 2,
    )
    const orderAfinal = await db.order.findUniqueOrThrow({ where: { id: orderA.id } })
    check("order status untouched", orderAfinal.status === "PAID_ESCROW")
    const dup = await db.auditLog.findFirst({
      where: { actorId: customer.id, action: "payment.duplicate_deposit", createdAt: { gte: testStarted } },
    })
    check("duplicate flagged for refund", dup !== null)

    console.log("\n7) provider failure path")
    res = await postWebhook(chargeEvent("ETP-TEST-B1", 15_000, "failed"))
    check("200 acknowledged", res.status === 200, `got ${res.status}`)
    p = await db.payment.findUniqueOrThrow({ where: { id: payB1.id } })
    check("payment FAILED", p.status === "FAILED")
    const orderBafter = await db.order.findUniqueOrThrow({ where: { id: orderB.id } })
    check("order still REQUESTED", orderBafter.status === "REQUESTED")
    check("no ledger for B", (await db.ledgerEntry.count({ where: { orderId: orderB.id } })) === 0)

    console.log("\n8) library invariants")
    let threw = false
    try {
      await postJournal(db, [
        { account: "CASH", debitMinor: 100, memo: "unbalanced" },
        { account: "ESCROW", creditMinor: 90, memo: "unbalanced" },
      ], { orderId: orderB.id })
    } catch {
      threw = true
    }
    check("unbalanced journal throws", threw)
    threw = false
    try {
      await postJournal(db, [
        { account: "CASH", debitMinor: 100, memo: "both sides" },
        { account: "ESCROW", debitMinor: 100, creditMinor: 100, memo: "both sides" },
      ], { orderId: orderB.id })
    } catch {
      threw = true
    }
    check("two-sided line throws", threw)

    // Release with the approved commission default (10% → fee 2000).
    await db.$transaction(async (tx) => {
      await postEscrowRelease(tx, {
        orderId: orderA.id,
        orderNumber: orderA.number,
        amountMinor: 20_000,
        feeMinor: 2_000,
      })
      await tx.order.update({ where: { id: orderA.id }, data: { platformFeeMinor: 2_000 } })
    })
    check("escrow fully released", (await orderEscrowHeldMinor(orderA.id)) === 0)
    check("platform fee 2000", (await accountBalanceMinor("PLATFORM_FEE")) === 2_000)
    check("tailor available 18000", (await accountBalanceMinor("TAILOR_AVAILABLE")) === 18_000)
    check("global ledger balances", await ledgerBalances())

    // Full refund on B (as if decline-refund, using a fresh deposit).
    await db.$transaction(async (tx) => {
      await postJournal(tx, [
        { account: "CASH", debitMinor: 15_000, memo: "provider settlement — B" },
        { account: "ESCROW", creditMinor: 15_000, memo: "escrow held — B" },
      ], { orderId: orderB.id })
    })
    await db.$transaction((tx) =>
      postFullRefund(tx, { orderId: orderB.id, orderNumber: orderB.number, amountMinor: 15_000, reason: "tailor declined" }),
    )
    check("refund zeroes B escrow", (await orderEscrowHeldMinor(orderB.id)) === 0)
    check("global ledger balances after refund", await ledgerBalances())
  } finally {
    // --- cleanup: remove every fixture row this script created -----------
    await db.auditLog.deleteMany({
      where: { actorId: customer.id, action: { startsWith: "payment." }, createdAt: { gte: testStarted } },
    })
    for (const order of [orderA, orderB]) {
      await db.ledgerEntry.deleteMany({ where: { orderId: order.id } })
      await db.payment.deleteMany({ where: { orderId: order.id } })
      await db.orderEvent.deleteMany({ where: { orderId: order.id } })
      await db.order.delete({ where: { id: order.id } })
    }
    console.log("\nfixtures cleaned up")
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exitCode = 1
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
