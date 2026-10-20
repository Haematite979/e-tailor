/**
 * Step 13 verification — payouts move real money to real bank accounts,
 * so this exercises the whole rail adversarially against the RUNNING dev
 * server's real endpoints (same discipline as check-payments.ts):
 *
 *   1. guardrails     — DRAFT studio refused, bankless refused, below
 *                       minimum refused, above available refused, single
 *                       in-flight rule, available can never go negative
 *   2. journals       — reserve (DR TAILOR_AVAILABLE / CR PAYOUTS) at
 *                       request; settle (DR PAYOUTS / CR CASH) only on
 *                       transfer.success; fail reverses exactly; reversed
 *                       claws back net — every path balanced, attribution
 *                       isolated per tailor
 *   3. webhook        — forged signature 401 / unknown ref no-op /
 *                       tampered amount flagged / replay idempotent
 *   4. sweep          — Bearer CRON_SECRET gate; weekly auto-payout pays
 *                       the full balance; backoff retry re-arms a FAILED
 *                       payout; crash-stuck PENDING re-driven
 *   5. statements     — month math, totals, CSV escaping, month bounds
 *   6. invariants     — global DR==CR after every group
 *
 * Fixtures (users, studios, orders, journals) are created and cleaned up
 * inside this script; the sweep's side effects on the SEEDED tailors are
 * snapshotted and restored (their auto payouts + journals deleted).
 *
 * Run with the dev server up: bun scripts/check-payouts.ts
 */
import { createHmac } from "node:crypto"

import { db } from "../src/lib/db"
import {
  ledgerBalances,
  postEscrowDeposit,
  postEscrowRelease,
  tailorAvailableMinor,
  tailorInFlightMinor,
  tailorLifetimeEarnedMinor,
} from "../src/lib/ledger"
import { createPayout, drivePayout } from "../src/lib/payout-flow"
import { payoutKnobs, payoutRetryBackoffMs } from "../src/lib/payouts"
import {
  buildStatement,
  parseStatementMonth,
  statementCsv,
} from "../src/lib/statement"

const WEBHOOK_URL = "http://localhost:3000/api/webhooks/payouts"
const SWEEP_URL = "http://localhost:3000/api/cron/payout-sweep"
const DEV_SECRET = process.env.DEV_WEBHOOK_SECRET ?? "dev-webhook-secret"
const CRON_SECRET = process.env.CRON_SECRET ?? ""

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

function transferEvent(reference: string, amountMinor: number, kind: "success" | "failed" | "reversed") {
  return {
    event: `transfer.${kind}`,
    data: { reference, amount: amountMinor, status: kind === "success" ? "success" : "failed" },
  }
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

/**
 * Backdate a payout's updatedAt. Prisma's @updatedAt normally rewrites
 * the timestamp on every update — but an EXPLICIT `updatedAt` in `data`
 * wins over the auto-touch (verified on both dialects, Prisma 6.19).
 *
 * (History: this was raw SQL binding an epoch-ms NUMBER — required by
 * the SQLite connector, whose DateTime storage is INTEGER and where a
 * TEXT write silently never matches numeric `lt`/`gt` filters — but the
 * same bind lands as a bigint on Postgres and is rejected with
 * P2010/42804. The typed update is dialect-free.)
 */
async function backdate(payoutId: string, msAgo: number): Promise<void> {
  await db.payout.update({
    where: { id: payoutId },
    data: { updatedAt: new Date(Date.now() - msAgo) },
  })
}

async function main() {
  const knobs = payoutKnobs()
  const testStarted = new Date()

  // --- fixtures -----------------------------------------------------------
  const mkUser = (phone: string, name: string) =>
    db.user.create({ data: { phone, name, roles: ["TAILOR"] } })
  const mkTailor = (
    userId: string,
    slug: string,
    status: "ACTIVE" | "DRAFT",
    withBank: boolean,
  ) =>
    db.tailorProfile.create({
      data: {
        userId,
        slug,
        businessName: `${slug} Studio`,
        bio: "check-payouts fixture",
        status,
        ...(withBank
          ? {
              bank: {
                create: {
                  bankCode: "044",
                  accountNumberLast4: "0001",
                  providerRecipientCode: "dev-rcp-044-0001",
                },
              },
            }
          : {}),
      },
    })
  const mkCustomer = () => db.user.create({ data: { phone: "08000000001", name: "Payout Fixture Buyer", roles: ["CUSTOMER"] } })

  // Snapshot the SEEDED tailors so the sweep section can restore them
  // (declared outside the try — the finally reads them even on early throw).
  const seededTailors = await db.tailorProfile.findMany({
    where: { slug: { in: ["amaka-stitches", "eze-and-sons", "fb-bridal-studio"] } },
    select: { id: true },
  })
  const seededBefore = new Map<string, number>()
  for (const t of seededTailors) {
    seededBefore.set(t.id, await tailorAvailableMinor(db, t.id))
  }

  // Fixture ids are tracked AS THEY ARE CREATED so the finally-block
  // cleanup works even when a later fixture step throws (P2002 residue
  // from an aborted run is otherwise unrecoverable without hand cleanup).
  const fixtureUserIds: string[] = []
  const fixtureTailorIds: string[] = []
  const fixtureOrderIds: string[] = []

  try {
  // P: the main fixture — ACTIVE, banked, earnings 5_400_000 (₦54,000)
  // T: sweep-A target — ACTIVE, banked, earnings 5_500_000, no payouts
  // Q: ACTIVE, bankless
  // R: ACTIVE, banked, earnings below the minimum
  // S: DRAFT, banked, earnings (status refusal, not balance refusal)
  const userP = await mkUser("08000000010", "Payout Fixture P"); fixtureUserIds.push(userP.id)
  const userT = await mkUser("08000000011", "Payout Fixture T"); fixtureUserIds.push(userT.id)
  const userQ = await mkUser("08000000012", "Payout Fixture Q"); fixtureUserIds.push(userQ.id)
  const userR = await mkUser("08000000013", "Payout Fixture R"); fixtureUserIds.push(userR.id)
  const userS = await mkUser("08000000014", "Payout Fixture S"); fixtureUserIds.push(userS.id)
  const buyer = await mkCustomer(); fixtureUserIds.push(buyer.id)
  const P = await mkTailor(userP.id, "check-payouts-p", "ACTIVE", true); fixtureTailorIds.push(P.id)
  const T = await mkTailor(userT.id, "check-payouts-t", "ACTIVE", true); fixtureTailorIds.push(T.id)
  const Q = await mkTailor(userQ.id, "check-payouts-q", "ACTIVE", false); fixtureTailorIds.push(Q.id)
  const R = await mkTailor(userR.id, "check-payouts-r", "ACTIVE", true); fixtureTailorIds.push(R.id)
  const S = await mkTailor(userS.id, "check-payouts-s", "DRAFT", true); fixtureTailorIds.push(S.id)

  const mkOrder = (number: string, tailorId: string) =>
    db.order.create({
      data: {
        number,
        customerId: buyer.id,
        tailorId,
        status: "COMPLETED",
        subtotalMinor: 6_000_000,
        totalMinor: 6_000_000,
        platformFeeMinor: 600_000,
        currency: "NGN",
        fulfilment: "PICKUP",
      },
    })

  // Earnings via the production release wrapper (fee 10% → net 5_400_000).
  const orderP = await mkOrder("ET-TESTPO-P", P.id); fixtureOrderIds.push(orderP.id)
  const orderT = await mkOrder("ET-TESTPO-T", T.id); fixtureOrderIds.push(orderT.id)
  const orderR = await mkOrder("ET-TESTPO-R", R.id); fixtureOrderIds.push(orderR.id)
  const orderS = await mkOrder("ET-TESTPO-S", S.id); fixtureOrderIds.push(orderS.id)
  for (const [order, net] of [
    [orderP, 5_400_000],
    [orderT, 5_500_000],
    [orderR, 400_000],
    [orderS, 5_400_000],
  ] as const) {
    await postEscrowDeposit(db, { orderId: order.id, orderNumber: order.number, amountMinor: 6_000_000 })
    await postEscrowRelease(db, {
      orderId: order.id,
      orderNumber: order.number,
      amountMinor: 6_000_000,
      feeMinor: 6_000_000 - net,
    })
  }

    // ------------------------------------------------------------------ 1
    console.log("\n1) request guardrails")
    let res = await createPayout({ tailorId: S.id, amountMinor: 5_400_000, currency: "NGN", reason: "t", actorId: userS.id })
    check("DRAFT studio refused", !res.ok && /not active/.test(res.error), JSON.stringify(res))

    res = await createPayout({ tailorId: Q.id, amountMinor: 5_400_000, currency: "NGN", reason: "t", actorId: userQ.id })
    check("bankless studio refused", !res.ok && /bank/.test(res.error), JSON.stringify(res))

    res = await createPayout({ tailorId: P.id, amountMinor: 499_900, currency: "NGN", reason: "t", actorId: userP.id })
    check("below minimum refused", !res.ok && /minimum/.test(res.error), JSON.stringify(res))

    res = await createPayout({ tailorId: P.id, amountMinor: 5_400_100, currency: "NGN", reason: "t", actorId: userP.id })
    check("above available refused", !res.ok && /more than/.test(res.error), JSON.stringify(res))

    check("R below minimum balance", 400_000 < knobs.minMinor)
    res = await createPayout({ tailorId: R.id, amountMinor: 400_000, currency: "NGN", reason: "t", actorId: userR.id })
    check("below-minimum balance refused", !res.ok && /minimum/.test(res.error), JSON.stringify(res))

    check("nothing created by refusals", (await db.payout.count({ where: { tailorId: { in: fixtureTailorIds } } })) === 0)

    // Happy path — the full available balance.
    res = await createPayout({ tailorId: P.id, amountMinor: 5_400_000, currency: "NGN", reason: "fixture full", actorId: userP.id })
    check("full-balance request ok", res.ok, JSON.stringify(res))
    const payout1 = res.ok ? await db.payout.findUniqueOrThrow({ where: { id: res.payoutId } }) : null
    check("status PENDING", payout1?.status === "PENDING")
    check("attempts 0, provider dev-sim", payout1?.attempts === 0 && payout1?.provider === "dev-sim")
    check("bank snapshot stored", payout1?.bankCode === "044" && payout1?.accountNumberLast4 === "0001")
    check("providerRef unique format", /^ETY-/.test(payout1?.providerRef ?? ""))

    const entries1 = payout1 ? await db.ledgerEntry.findMany({ where: { payoutId: payout1.id } }) : []
    check("reservation journal = 2 lines", entries1.length === 2, `got ${entries1.length}`)
    const dr1 = entries1.find((e) => e.account === "TAILOR_AVAILABLE")
    const cr1 = entries1.find((e) => e.account === "PAYOUTS")
    check("DR TAILOR_AVAILABLE 5400000", dr1?.debitMinor === 5_400_000 && dr1.creditMinor === 0)
    check("CR PAYOUTS 5400000", cr1?.creditMinor === 5_400_000 && cr1.debitMinor === 0)

    check("available drained to 0", (await tailorAvailableMinor(db, P.id)) === 0)
    check("in-flight = 5400000", (await tailorInFlightMinor(db, P.id)) === 5_400_000)
    check("lifetime untouched by payout", (await tailorLifetimeEarnedMinor(db, P.id)) === 5_400_000)
    check("T's available untouched (attribution isolation)", (await tailorAvailableMinor(db, T.id)) === 5_500_000)

    res = await createPayout({ tailorId: P.id, amountMinor: 500_000, currency: "NGN", reason: "t", actorId: userP.id })
    check("second payout while in-flight refused", !res.ok && /on the way/.test(res.error), JSON.stringify(res))
    check("still exactly one payout for P", (await db.payout.count({ where: { tailorId: P.id } })) === 1)
    check("ledger balanced after group 1", await ledgerBalances())

    // ------------------------------------------------------------------ 2
    console.log("\n2) drive through the provider")
    const driven = payout1 ? await drivePayout(payout1.id, userP.id) : "noop"
    check("drive → processing", driven === "processing")
    const payout1b = await db.payout.findUniqueOrThrow({ where: { id: payout1!.id } })
    check("status PROCESSING, attempts 1", payout1b.status === "PROCESSING" && payout1b.attempts === 1)
    check("no new journal at drive time", (await db.ledgerEntry.count({ where: { payoutId: payout1!.id } })) === 2)
    const ref1 = payout1b.providerRef!

    // ------------------------------------------------------------------ 3
    console.log("\n3) payout webhook")
    let w = await postWebhook(transferEvent(ref1, 5_400_000, "success"), "wrong-secret")
    check("forged signature → 401", w.status === 401, `got ${w.status}`)
    check("status untouched by forgery", (await db.payout.findUniqueOrThrow({ where: { id: payout1!.id } })).status === "PROCESSING")

    w = await postWebhook(transferEvent("ETY-DOES-NOT-EXIST", 540_000, "success"))
    check("unknown reference → 200 no-op", w.status === 200, `got ${w.status}`)

    w = await postWebhook(transferEvent(ref1, 539_999, "success"))
    check("tampered amount acknowledged", w.status === 200, `got ${w.status}`)
    check("tampered amount did not settle", (await db.payout.findUniqueOrThrow({ where: { id: payout1!.id } })).status === "PROCESSING")
    const mismatch = await db.auditLog.findFirst({
      where: { action: "payout.amount_mismatch", createdAt: { gte: testStarted } },
    })
    check("mismatch flagged in audit", mismatch !== null)

    w = await postWebhook(transferEvent(ref1, 5_400_000, "success"))
    check("transfer.success → 200", w.status === 200, `got ${w.status}`)
    const payout1c = await db.payout.findUniqueOrThrow({ where: { id: payout1!.id } })
    check("status PAID", payout1c.status === "PAID")
    check("processedAt set", payout1c.processedAt !== null)
    const entries1c = await db.ledgerEntry.findMany({ where: { payoutId: payout1!.id } })
    check("settle journal added (4 lines total)", entries1c.length === 4, `got ${entries1c.length}`)
    const dr2 = entries1c.find((e) => e.account === "PAYOUTS" && e.debitMinor > 0)
    const cr2 = entries1c.find((e) => e.account === "CASH")
    check("DR PAYOUTS 5400000", dr2?.debitMinor === 5_400_000)
    check("CR CASH 5400000", cr2?.creditMinor === 5_400_000)
    check("in-flight back to 0", (await tailorInFlightMinor(db, P.id)) === 0)
    check("available still 0 (money left)", (await tailorAvailableMinor(db, P.id)) === 0)
    const sentNote = await db.notification.findFirst({
      where: { userId: userP.id, type: "payout.sent", createdAt: { gte: testStarted } },
    })
    check("payout.sent notification", sentNote !== null)

    w = await postWebhook(transferEvent(ref1, 5_400_000, "success"))
    check("replay → 200", w.status === 200, `got ${w.status}`)
    check("replay idempotent (still 4 lines)", (await db.ledgerEntry.count({ where: { payoutId: payout1!.id } })) === 4)
    check("still PAID", (await db.payout.findUniqueOrThrow({ where: { id: payout1!.id } })).status === "PAID")

    // --- reversed path: claw back the settled payout -------------------
    // (runs BEFORE the fail fixture — the clawback is what makes the
    // balance available to fund it)
    w = await postWebhook(transferEvent(ref1, 5_400_000, "reversed"))
    check("transfer.reversed → 200", w.status === 200, `got ${w.status}`)
    const payout1d = await db.payout.findUniqueOrThrow({ where: { id: payout1!.id } })
    check("settled payout now FAILED", payout1d.status === "FAILED")
    const entries1d = await db.ledgerEntry.findMany({ where: { payoutId: payout1!.id } })
    check("clawback journal added (6 lines)", entries1d.length === 6, `got ${entries1d.length}`)
    const clawDr = entries1d.find((e) => e.account === "CASH" && e.debitMinor > 0)
    const clawCr = entries1d.find((e) => e.account === "TAILOR_AVAILABLE" && e.creditMinor > 0)
    check("DR CASH 5400000", clawDr?.debitMinor === 5_400_000)
    check("CR TAILOR_AVAILABLE 5400000", clawCr?.creditMinor === 5_400_000)
    check("available restored to 5400000", (await tailorAvailableMinor(db, P.id)) === 5_400_000)

    // --- fail path on a second payout ---------------------------------
    res = await createPayout({ tailorId: P.id, amountMinor: 1_500_000, currency: "NGN", reason: "fixture fail", actorId: userP.id })
    check("payout funded by the clawback", res.ok, JSON.stringify(res))
    if (!res.ok) throw new Error("payout2 fixture missing")
    const payout2 = await db.payout.findUniqueOrThrow({ where: { id: res.payoutId } })
    check("available 3900000 while payout2 reserved", (await tailorAvailableMinor(db, P.id)) === 3_900_000)
    await drivePayout(payout2.id, userP.id)
    const ref2 = payout2.providerRef!
    w = await postWebhook(transferEvent(ref2, 1_500_000, "failed"))
    check("transfer.failed → 200", w.status === 200, `got ${w.status}`)
    const payout2b = await db.payout.findUniqueOrThrow({ where: { id: payout2.id } })
    check("status FAILED, attempts 2", payout2b.status === "FAILED" && payout2b.attempts === 2)
    const entries2 = await db.ledgerEntry.findMany({ where: { payoutId: payout2.id } })
    check("reverse journal added (4 lines)", entries2.length === 4, `got ${entries2.length}`)
    const revDr = entries2.find((e) => e.account === "PAYOUTS" && e.debitMinor > 0)
    const revCr = entries2.find((e) => e.account === "TAILOR_AVAILABLE" && e.creditMinor > 0)
    check("DR PAYOUTS 1500000", revDr?.debitMinor === 1_500_000)
    check("CR TAILOR_AVAILABLE 1500000 (money back)", revCr?.creditMinor === 1_500_000)
    check("available restored to 5400000", (await tailorAvailableMinor(db, P.id)) === 5_400_000)
    const failedNote = await db.notification.findFirst({
      where: { userId: userP.id, type: "payout.failed", createdAt: { gte: testStarted } },
    })
    check("payout.failed notification", failedNote !== null)
    check("ledger balanced after group 3", await ledgerBalances())

    // ------------------------------------------------------------------ 4
    console.log("\n4) sweeps (weekly auto / retry backoff / stuck recovery)")
    let sw = await fetch(SWEEP_URL, { method: "POST" })
    check("sweep without secret → 401", sw.status === 401, `got ${sw.status}`)
    sw = await fetch(SWEEP_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${CRON_SECRET}x` },
    })
    check("sweep with wrong secret → 401", sw.status === 401, `got ${sw.status}`)

    // Stuck PENDING: reserve but never drive (the crash window).
    res = await createPayout({ tailorId: P.id, amountMinor: 900_000, currency: "NGN", reason: "fixture stuck", actorId: userP.id })
    const payout3 = res.ok ? await db.payout.findUniqueOrThrow({ where: { id: res.payoutId } }) : null
    check("stuck fixture PENDING (undriven)", payout3?.status === "PENDING")
    check("available 4500000 after reserving 900000", (await tailorAvailableMinor(db, P.id)) === 4_500_000)

    // Backdate: payout2 FAILED beyond its backoff window; payout3 PENDING
    // beyond the stuck window.
    await backdate(payout2.id, payoutRetryBackoffMs(payout2b.attempts) + 3_600_000)
    await backdate(payout3!.id, knobs.stuckMinutes * 60_000 + 60_000)

    sw = await fetch(SWEEP_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    })
    check("sweep authorized → 200", sw.status === 200, `got ${sw.status}`)
    const report = (await sw.json()) as {
      auto: { created: number; processing: number; skipped: string[] }
      retry: { candidates: number; reattempted: number }
      stuck: { found: number; driven: number }
    }
    check("retry sweep re-armed the FAILED payout", report.retry.reattempted >= 1, JSON.stringify(report.retry))
    const payout2c = await db.payout.findUniqueOrThrow({ where: { id: payout2.id } })
    check("payout2 rearmed → PROCESSING, attempts 3", payout2c.status === "PROCESSING" && payout2c.attempts === 3)
    check("stuck sweep drove payout3", report.stuck.driven >= 1, JSON.stringify(report.stuck))
    const payout3b = await db.payout.findUniqueOrThrow({ where: { id: payout3!.id } })
    check("payout3 → PROCESSING", payout3b.status === "PROCESSING")

    // Settle the retried payout — full crash-to-recovery cycle.
    w = await postWebhook(transferEvent(payout2.providerRef!, 1_500_000, "success"))
    check("retried payout settles", w.status === 200 && (await db.payout.findUniqueOrThrow({ where: { id: payout2.id } })).status === "PAID")
    check("available 3000000 (payout2 settled + payout3 still in flight)", (await tailorAvailableMinor(db, P.id)) === 3_000_000)

    // Weekly auto: T (banked, 550000, never paid) gets the full balance.
    check("auto sweep created payouts", report.auto.created >= 1, JSON.stringify(report.auto))
    const autoT = await db.payout.findFirst({
      where: { tailorId: T.id, reason: "Weekly auto-payout" },
    })
    check("T auto payout for the full balance", autoT?.amountMinor === 5_500_000 && autoT.status === "PROCESSING")
    check("T available drained", (await tailorAvailableMinor(db, T.id)) === 0)
    check("T in-flight 5500000", (await tailorInFlightMinor(db, T.id)) === 5_500_000)
    check("bankless Q skipped", report.auto.skipped.some((s) => s.includes("check-payouts-q")))
    check("below-min R skipped", report.auto.skipped.some((s) => s.includes("check-payouts-r")))

    // Seeded tailors: snapshotted → auto-paid → restored in cleanup.
    for (const t of seededTailors) {
      const now = await tailorAvailableMinor(db, t.id)
      const before = seededBefore.get(t.id)!
      check(`seeded ${t.id.slice(-4)} auto-paid to 0`, now === 0, `before ${before} after ${now}`)
    }
    check("ledger balanced after group 4", await ledgerBalances())

    // ------------------------------------------------------------------ 5
    console.log("\n5) statements")
    const now = new Date()
    const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`
    const stmt = await buildStatement(db, P.id, now.getUTCFullYear(), now.getUTCMonth() + 1)
    check("statement has earning lines", stmt.lines.some((l) => l.kind === "earning"))
    check("statement has payout lines", stmt.lines.some((l) => l.kind === "payout"))
    check("earned net = 540000 (one release)", stmt.earnedNetMinor === 5_400_000, `got ${stmt.earnedNetMinor}`)
    check("fees = 600000", stmt.feesMinor === 600_000, `got ${stmt.feesMinor}`)
    // Payouts created this month for P: payout1 540000 + payout2 150000 + payout3 90000 = 780000
    check("paid out total = 7800000", stmt.paidOutMinor === 7_800_000, `got ${stmt.paidOutMinor}`)
    check("lines chronological", stmt.lines.every((l, i) => i === 0 || l.at >= stmt.lines[i - 1].at))

    check("parseStatementMonth: invalid", parseStatementMonth("2026-13") === null && parseStatementMonth("nope") === null)
    check("parseStatementMonth: before epoch", parseStatementMonth("2025-12") === null)
    check("parseStatementMonth: future", parseStatementMonth("2027-01") === null)
    check("parseStatementMonth: current default", parseStatementMonth(undefined)?.year === now.getUTCFullYear())

    const csv = statementCsv(stmt, 'Fix,ture "P"')
    check("csv escapes quotes", csv.includes('"Fix,ture ""P"""'))
    check("csv header row", csv.startsWith("E-Tailor earnings statement"))
    check("csv totals row", csv.trimEnd().endsWith(`${(stmt.feesMinor / 100).toFixed(2)},${(stmt.earnedNetMinor / 100).toFixed(2)},${(stmt.paidOutMinor / 100).toFixed(2)}`))

    check("ledger balanced after group 5", await ledgerBalances())
  } finally {
    // --- cleanup -----------------------------------------------------------
    // 1. everything the sweep created after testStarted (fixture T's auto
    //    payout AND the seeded tailors' auto payouts) + their journals
    const sweepPayouts = await db.payout.findMany({
      where: { createdAt: { gte: testStarted }, reason: "Weekly auto-payout" },
      select: { id: true },
    })
    const sweepIds = sweepPayouts.map((p) => p.id)
    if (sweepIds.length > 0) {
      await db.ledgerEntry.deleteMany({ where: { payoutId: { in: sweepIds } } })
      await db.payout.deleteMany({ where: { id: { in: sweepIds } } })
    }
    // 2. fixture payouts + journals + notifications
    const fixturePayouts = await db.payout.findMany({
      where: { tailorId: { in: fixtureTailorIds } },
      select: { id: true },
    })
    const fixturePayoutIds = fixturePayouts.map((p) => p.id)
    if (fixturePayoutIds.length > 0) {
      await db.ledgerEntry.deleteMany({ where: { payoutId: { in: fixturePayoutIds } } })
      await db.notification.deleteMany({ where: { type: { in: ["payout.sent", "payout.failed"] }, createdAt: { gte: testStarted } } })
      await db.payout.deleteMany({ where: { id: { in: fixturePayoutIds } } })
    }
    // 3. fixture orders + journals + studios + users (audits FIRST —
    //    AuditLog.actorId is a Restrict FK to User)
    await db.ledgerEntry.deleteMany({ where: { orderId: { in: fixtureOrderIds } } })
    await db.order.deleteMany({ where: { id: { in: fixtureOrderIds } } })
    await db.bankAccount.deleteMany({ where: { tailorId: { in: fixtureTailorIds } } })
    await db.tailorProfile.deleteMany({ where: { id: { in: fixtureTailorIds } } })
    await db.auditLog.deleteMany({ where: { action: { startsWith: "payout." }, createdAt: { gte: testStarted } } })
    await db.user.deleteMany({ where: { id: { in: fixtureUserIds } } })

    // 4. prove the seeded tailors were restored
    let restored = true
    for (const t of seededTailors) {
      const nowBal = await tailorAvailableMinor(db, t.id)
      if (nowBal !== seededBefore.get(t.id)) restored = false
    }
    console.log(`\nseeded balances restored: ${restored}`)
    console.log("global ledger balances:", await ledgerBalances())
    console.log("fixtures cleaned up")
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
