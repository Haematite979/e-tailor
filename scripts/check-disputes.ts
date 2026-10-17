/**
 * Step 14 verification — disputes + admin rulings + refund transfers,
 * exercised adversarially against the real database (+ the RUNNING dev
 * server for the guarded sweep endpoint and the evidence file route):
 *
 *   1. open eligibility — not-mine refused, unpaid refused, REQUESTED
 *      refused, COMPLETED (window closed) refused, happy path flips
 *      DISPUTED + first thread row + event + notification + dispute-rate
 *      recompute; double-open refused
 *   2. thread        — evidence appends; tailor first response flips
 *      OPEN → TAILOR_RESPONDED exactly once; outsider refused; empty
 *      refused; admin note allowed; thread closes on resolve
 *   3. under review  — conditional flip; second call loses the race
 *   4. rulings       — RELEASE (shared release path, fee frozen),
 *      FULL_REFUND (2-line journal, refundMinor = ledger truth),
 *      PARTIAL_REFUND (4-line escrow drain, un-commissioned refund
 *      base, kept share > 0), bad refunds refused, REDO (no money,
 *      order back to ADJUSTMENTS), double ruling impossible, ruling
 *      note lands in the thread, both parties notified
 *   5. REDO round-trip — the pipeline resumes: ADJUSTMENTS → … →
 *      DELIVERED → normal release; money moves exactly once at the end
 *   6. sweep interplay (HTTP) — a disputed DELIVERED order is FROZEN
 *      (auto-release skips it); an undisputed one completes on schedule
 *      and can then no longer be disputed
 *   7. evidence files — dispute URL signing: round trip, expiry,
 *      tamper, cross-domain; the route refuses no-session and no-sig
 *      reads; unguessable-name rule blocks traversal
 *   8. invariants    — global DR == CR after every group
 *
 * Fixtures are created and cleaned up inside this script. Run with the
 * dev server up: bun scripts/check-disputes.ts
 */
import { createHmac } from "node:crypto"

import { db } from "../src/lib/db"
import {
  addDisputeMessage,
  DISPUTE_PHOTO_RE,
  notifyDisputeMessage,
  notifyDisputeOpened,
  notifyDisputeResolved,
  openDispute,
  resolveDispute,
  startDisputeReview,
} from "../src/lib/disputes"
import { completeOrderAndRelease } from "../src/lib/order-flow"
import { ledgerBalances, orderEscrowHeldMinor, postEscrowDeposit } from "../src/lib/ledger"
import {
  deleteStored,
  saveBuffer,
  signDisputeUrl,
  verifyDisputeSignature,
  verifyChatSignature,
} from "../src/lib/storage"

const SWEEP_URL = "http://localhost:3000/api/cron/order-sweeps"
const CRON_SECRET = process.env.CRON_SECRET ?? ""

let passed = 0
let failed = 0
function check(label: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++
    console.log(`  ✓ ${label}`)
  } else {
    failed++
    console.error(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`)
  }
}

const MIN = 60_000
const HOUR = 60 * MIN
const now = Date.now()

async function purgeFixtures() {
  // A crashed earlier run can leave fixtures behind — remove the whole
  // chain so re-runs start honest (check-chat precedent).
  const staleUsers = await db.user.findMany({
    where: { name: { startsWith: "Dispute Fixture" } },
    select: { id: true },
  })
  const staleIds = staleUsers.map((u) => u.id)
  if (staleIds.length === 0) return
  const staleTailors = await db.tailorProfile.findMany({
    where: { userId: { in: staleIds } },
    select: { id: true },
  })
  const staleTailorIds = staleTailors.map((t) => t.id)
  const staleOrders = await db.order.findMany({
    where: { OR: [{ customerId: { in: staleIds } }, { tailorId: { in: staleTailorIds } }] },
    select: { id: true },
  })
  const staleOrderIds = staleOrders.map((o) => o.id)
  await db.auditLog.deleteMany({ where: { actorId: { in: staleIds } } })
  await db.notification.deleteMany({ where: { userId: { in: staleIds } } })
  if (staleOrderIds.length > 0) {
    await db.ledgerEntry.deleteMany({ where: { orderId: { in: staleOrderIds } } })
    await db.payment.deleteMany({ where: { orderId: { in: staleOrderIds } } })
    await db.order.deleteMany({ where: { id: { in: staleOrderIds } } })
  }
  await db.tailorProfile.deleteMany({ where: { userId: { in: staleIds } } })
  await db.user.deleteMany({ where: { id: { in: staleIds } } })
}

async function main() {
  if (!CRON_SECRET) {
    console.error("CRON_SECRET missing from .env — cannot test the sweep endpoint.")
    process.exit(1)
  }
  await purgeFixtures()

  const testStarted = new Date()
  const fixtureUserIds: string[] = []
  const fixtureOrderIds: string[] = []
  let fixtureTailorId = ""

  try {
    // --- fixtures ---------------------------------------------------------
    const userT = await db.user.create({ data: { phone: "08111000001", name: "Dispute Fixture Tailor", roles: ["TAILOR"] } })
    const userC = await db.user.create({ data: { phone: "08111000002", name: "Dispute Fixture Customer", roles: ["CUSTOMER"] } })
    const userO = await db.user.create({ data: { phone: "08111000003", name: "Dispute Fixture Outsider", roles: ["CUSTOMER"] } })
    const userA = await db.user.create({ data: { phone: "08111000004", name: "Dispute Fixture Admin", roles: ["ADMIN"] } })
    fixtureUserIds.push(userT.id, userC.id, userO.id, userA.id)

    const T = await db.tailorProfile.create({
      data: {
        userId: userT.id,
        slug: "check-disputes-t",
        businessName: "Check Disputes Studio",
        bio: "check-disputes fixture",
        status: "ACTIVE",
        // commissionBps null → platform default (1000 in dev = 10%)
      },
    })
    fixtureTailorId = T.id

    let seq = 0
    const mkOrder = async (args: {
      status: "REQUESTED" | "IN_PROGRESS" | "DELIVERED" | "COMPLETED"
      paid?: boolean
      autoReleasePast?: boolean
      subtotalMinor?: number
      /** Deposit actually held (defaults to subtotal); a deposit+balance
       * order holds less than the subtotal — the kept-share edge needs one. */
      depositMinor?: number
    }) => {
      const subtotalMinor = args.subtotalMinor ?? 6_000_000
      const depositMinor = args.depositMinor ?? subtotalMinor
      const order = await db.order.create({
        data: {
          number: `ET-TESTDP-${++seq}`,
          customerId: userC.id,
          tailorId: T.id,
          status: args.status,
          subtotalMinor,
          deliveryFeeMinor: 0,
          totalMinor: subtotalMinor,
          currency: "NGN",
          fulfilment: "PICKUP",
          ...(args.autoReleasePast ? { autoReleaseAt: new Date(now - 2 * HOUR) } : {}),
        },
      })
      fixtureOrderIds.push(order.id)
      if (args.paid) {
        await db.payment.create({
          data: {
            orderId: order.id,
            provider: "paystack",
            providerRef: `testdp-${order.id}`,
            amountMinor: depositMinor,
            kind: "ESCROW_DEPOSIT",
            status: "SUCCESS",
          },
        })
        await postEscrowDeposit(db, {
          orderId: order.id,
          orderNumber: order.number,
          amountMinor: depositMinor,
        })
      }
      return order
    }

    // ------------------------------------------------------------------ 1
    console.log("\n1) open eligibility")
    const ordOpen = await mkOrder({ status: "IN_PROGRESS", paid: true })
    const ordUnpaid = await mkOrder({ status: "IN_PROGRESS" })
    const ordRequested = await mkOrder({ status: "REQUESTED" })
    const ordCompleted = await mkOrder({ status: "COMPLETED", paid: true })

    let out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordOpen.id, customerId: userO.id, reason: "not my order at all", photos: [] }),
    )
    check("not-mine refused", !out.ok && out.reason === "not-found", JSON.stringify(out))

    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordUnpaid.id, customerId: userC.id, reason: "never paid for this one", photos: [] }),
    )
    check("unpaid refused", !out.ok && out.reason === "not-eligible", JSON.stringify(out))

    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordRequested.id, customerId: userC.id, reason: "not even accepted yet", photos: [] }),
    )
    check("REQUESTED refused", !out.ok && out.reason === "not-eligible", JSON.stringify(out))

    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordCompleted.id, customerId: userC.id, reason: "too late, already released", photos: [] }),
    )
    check("COMPLETED refused (window closed)", !out.ok && out.reason === "not-eligible", JSON.stringify(out))

    out = await db.$transaction((tx) =>
      openDispute(tx, {
        orderId: ordOpen.id,
        customerId: userC.id,
        reason: "The neckline was cut 4cm deeper than the measurement profile asked for.",
        photos: [],
      }),
    )
    check("happy path opens", out.ok, JSON.stringify(out))
    const disputeOpen = out.ok ? await db.dispute.findUniqueOrThrow({ where: { orderId: ordOpen.id } }) : null
    check("order flipped DISPUTED", (await db.order.findUniqueOrThrow({ where: { id: ordOpen.id } })).status === "DISPUTED")
    check("dispute OPEN", disputeOpen?.status === "OPEN")
    check("first thread row written", disputeOpen != null && (await db.disputeMessage.count({ where: { disputeId: disputeOpen.id } })) === 1)
    check(
      "DISPUTED event logged",
      (await db.orderEvent.count({ where: { orderId: ordOpen.id, status: "DISPUTED" } })) === 1,
    )
    // Notifications are the ACTION layer's post-commit job — invoke the
    // same helper the action invokes, then assert the rows.
    await notifyDisputeOpened(ordOpen.id, userC.id, "The neckline was cut 4cm deeper than asked.")
    const openedNote = await db.notification.findFirst({
      where: { type: "dispute.opened", userId: userT.id },
      orderBy: { createdAt: "desc" },
    })
    check("tailor notified of opening", openedNote != null)

    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordOpen.id, customerId: userC.id, reason: "trying to open a second one", photos: [] }),
    )
    check("double-open refused", !out.ok && (out.reason === "not-eligible" || out.reason === "lost-race"), JSON.stringify(out))

    check("ledger balanced after group 1", await ledgerBalances())

    // ------------------------------------------------------------------ 2
    console.log("\n2) evidence thread")
    let msg = await db.$transaction((tx) =>
      addDisputeMessage(tx, { disputeId: disputeOpen!.id, authorId: userC.id, body: "Adding a photo of the neckline.", photos: [] }),
    )
    check("customer evidence appends", msg.ok && msg.role === "CUSTOMER", JSON.stringify(msg))
    check("status stays OPEN (customer post)", (await db.dispute.findUniqueOrThrow({ where: { id: disputeOpen!.id } })).status === "OPEN")

    msg = await db.$transaction((tx) =>
      addDisputeMessage(tx, { disputeId: disputeOpen!.id, authorId: userO.id, body: "intruder", photos: [] }),
    )
    check("outsider refused", !msg.ok && msg.reason === "not-found", JSON.stringify(msg))

    msg = await db.$transaction((tx) =>
      addDisputeMessage(tx, { disputeId: disputeOpen!.id, authorId: userC.id, body: "", photos: [] }),
    )
    check("empty message refused", !msg.ok && msg.reason === "empty", JSON.stringify(msg))

    msg = await db.$transaction((tx) =>
      addDisputeMessage(tx, {
        disputeId: disputeOpen!.id,
        authorId: userT.id,
        body: "The measurement update arrived after cutting — I can correct the neckline in two days.",
        photos: [],
      }),
    )
    check("tailor first response flips TAILOR_RESPONDED", msg.ok && msg.role === "TAILOR", JSON.stringify(msg))
    check("status TAILOR_RESPONDED", (await db.dispute.findUniqueOrThrow({ where: { id: disputeOpen!.id } })).status === "TAILOR_RESPONDED")
    await notifyDisputeMessage(ordOpen.id, userT.id, "TAILOR", "I can correct the neckline in two days.", 0)
    const respondedNote = await db.notification.findFirst({
      where: { type: "dispute.responded", userId: userC.id },
      orderBy: { createdAt: "desc" },
    })
    check("customer notified of response", respondedNote != null)

    msg = await db.$transaction((tx) =>
      addDisputeMessage(tx, { disputeId: disputeOpen!.id, authorId: userT.id, body: "second message from the tailor", photos: [] }),
    )
    check("second tailor message appends", msg.ok)
    check("status unchanged by second message", (await db.dispute.findUniqueOrThrow({ where: { id: disputeOpen!.id } })).status === "TAILOR_RESPONDED")
    check("thread has 4 rows", (await db.disputeMessage.count({ where: { disputeId: disputeOpen!.id } })) === 4)

    msg = await db.$transaction((tx) =>
      addDisputeMessage(tx, { disputeId: disputeOpen!.id, authorId: userA.id, body: "Platform note: evidence reviewed.", photos: [] }),
    )
    check("admin note allowed", msg.ok && msg.role === "ADMIN", JSON.stringify(msg))

    check("photo regex accepts minted dispute names", DISPUTE_PHOTO_RE.test("/api/files/dispute/" + "a".repeat(32) + ".jpg"))
    check("photo regex rejects review names", !DISPUTE_PHOTO_RE.test("/api/files/review/" + "a".repeat(32) + ".jpg"))
    check("photo regex rejects traversal", !DISPUTE_PHOTO_RE.test("/api/files/dispute/../../kyc/x.png"))

    check("ledger balanced after group 2", await ledgerBalances())

    // ------------------------------------------------------------------ 3
    console.log("\n3) under review")
    let rev = await startDisputeReview(db, disputeOpen!.id)
    check("review flip ok", rev.ok, JSON.stringify(rev))
    check("status UNDER_REVIEW", (await db.dispute.findUniqueOrThrow({ where: { id: disputeOpen!.id } })).status === "UNDER_REVIEW")
    rev = await startDisputeReview(db, disputeOpen!.id)
    check("second review call loses race", !rev.ok && rev.reason === "lost-race", JSON.stringify(rev))

    // ------------------------------------------------------------------ 4
    console.log("\n4) rulings")
    // RELEASE on a disputed DELIVERED order (created here; group 6 runs the
    // sweep-freeze proof on a sibling).
    const ordRelease = await mkOrder({ status: "DELIVERED", paid: true, autoReleasePast: true })
    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordRelease.id, customerId: userC.id, reason: "released after review", photos: [] }),
    )
    check("DELIVERED order disputable", out.ok, JSON.stringify(out))

    const disputeRelease = await db.dispute.findUniqueOrThrow({ where: { orderId: ordRelease.id } })
    let res = await db.$transaction((tx) =>
      resolveDispute(tx, { disputeId: disputeRelease.id, adminId: userA.id, resolution: "RELEASE", refundMinor: null, note: "work stands" }),
    )
    check("RELEASE ruling ok", res.ok && res.resolution === "RELEASE", JSON.stringify(res))
    const ordReleaseAfter = await db.order.findUniqueOrThrow({ where: { id: ordRelease.id } })
    check("order COMPLETED after RELEASE", ordReleaseAfter.status === "COMPLETED")
    check("fee frozen on order row (10% of 6000000)", ordReleaseAfter.platformFeeMinor === 600_000, `got ${ordReleaseAfter.platformFeeMinor}`)
    {
      const lines = await db.ledgerEntry.findMany({ where: { orderId: ordRelease.id } })
      const escDr = lines.filter((l) => l.account === "ESCROW" && l.debitMinor > 0).reduce((s, l) => s + l.debitMinor, 0)
      check("escrow drained (DR ESCROW 6000000)", escDr === 6_000_000, `got ${escDr}`)
      check(
        "release journal 3 lines (fee + tailor share)",
        lines.filter((l) => l.account === "PLATFORM_FEE").length === 1 &&
          lines.filter((l) => l.account === "TAILOR_AVAILABLE" && l.creditMinor === 5_400_000).length === 1,
      )
    }

    // FULL_REFUND
    const ordFull = await mkOrder({ status: "IN_PROGRESS", paid: true })
    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordFull.id, customerId: userC.id, reason: "wrong fabric entirely", photos: [] }),
    )
    const disputeFull = await db.dispute.findUniqueOrThrow({ where: { orderId: ordFull.id } })
    res = await db.$transaction((tx) =>
      resolveDispute(tx, { disputeId: disputeFull.id, adminId: userA.id, resolution: "FULL_REFUND", refundMinor: null, note: "fabric mismatch, tailor concedes" }),
    )
    check("FULL_REFUND ruling ok", res.ok && res.refundMinor === 6_000_000, JSON.stringify(res))
    check("order REFUNDED", (await db.order.findUniqueOrThrow({ where: { id: ordFull.id } })).status === "REFUNDED")
    check("dispute refundMinor = ledger truth", (await db.dispute.findUniqueOrThrow({ where: { id: disputeFull.id } })).refundMinor === 6_000_000)
    {
      const lines = await db.ledgerEntry.findMany({ where: { orderId: ordFull.id } })
      check(
        "refund journal exact (DR ESCROW / CR CASH)",
        lines.some((l) => l.account === "ESCROW" && l.debitMinor === 6_000_000) &&
          lines.some((l) => l.account === "CASH" && l.creditMinor === 6_000_000),
      )
    }

    // PARTIAL_REFUND — subtotal 6,000,000, refund 2,000,000 →
    // fee = (6M − 2M) × 10% = 400,000; kept = 6M − 2M − 400k = 3,600,000.
    const ordPartial = await mkOrder({ status: "IN_PROGRESS", paid: true })
    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordPartial.id, customerId: userC.id, reason: "sleeve length off by 2cm", photos: [] }),
    )
    const disputePartial = await db.dispute.findUniqueOrThrow({ where: { orderId: ordPartial.id } })
    res = await db.$transaction((tx) =>
      resolveDispute(tx, { disputeId: disputePartial.id, adminId: userA.id, resolution: "PARTIAL_REFUND", refundMinor: 2_000_000, note: "repairable deviation" }),
    )
    check("PARTIAL ruling ok", res.ok && res.refundMinor === 2_000_000, JSON.stringify(res))
    const ordPartialAfter = await db.order.findUniqueOrThrow({ where: { id: ordPartial.id } })
    check("order COMPLETED after PARTIAL", ordPartialAfter.status === "COMPLETED")
    check("fee = bps × (subtotal − refund)", ordPartialAfter.platformFeeMinor === 400_000, `got ${ordPartialAfter.platformFeeMinor}`)
    {
      const lines = await db.ledgerEntry.findMany({ where: { orderId: ordPartial.id } })
      const escDr = lines.filter((l) => l.account === "ESCROW" && l.debitMinor > 0).reduce((s, l) => s + l.debitMinor, 0)
      const cashCr = lines.filter((l) => l.account === "CASH" && l.creditMinor > 0).reduce((s, l) => s + l.creditMinor, 0)
      const tailorCr = lines.filter((l) => l.account === "TAILOR_AVAILABLE").reduce((s, l) => s + l.creditMinor, 0)
      check("escrow drained once", escDr === 6_000_000, `got ${escDr}`)
      check("customer refunded 2000000", cashCr === 2_000_000, `got ${cashCr}`)
      check("tailor keeps 3600000", tailorCr === 3_600_000, `got ${tailorCr}`)
      check("kept + refund + fee = held", tailorCr + cashCr + 400_000 === 6_000_000)
      check("escrow balance zero after ruling", (await orderEscrowHeldMinor(ordPartial.id)) === 0)
    }

    // bad refunds
    res = await db.$transaction((tx) =>
      resolveDispute(tx, { disputeId: disputePartial.id, adminId: userA.id, resolution: "PARTIAL_REFUND", refundMinor: 1, note: null }),
    )
    check("ruling twice refused", !res.ok && res.reason === "already-resolved", JSON.stringify(res))

    // Subtotal 1M but only 500k actually held (deposit+balance shape) —
    // the only state where a refund can mathematically swallow the
    // tailor's share: refund 499k + fee 50.1k > held 500k.
    const ordBad = await mkOrder({ status: "IN_PROGRESS", paid: true, subtotalMinor: 1_000_000, depositMinor: 500_000 })
    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordBad.id, customerId: userC.id, reason: "edge case refunds", photos: [] }),
    )
    const disputeBad = await db.dispute.findUniqueOrThrow({ where: { orderId: ordBad.id } })
    res = await db.$transaction((tx) =>
      resolveDispute(tx, { disputeId: disputeBad.id, adminId: userA.id, resolution: "PARTIAL_REFUND", refundMinor: 500_000, note: null }),
    )
    check("refund ≥ held refused", !res.ok && res.reason === "bad-refund", JSON.stringify(res))
    res = await db.$transaction((tx) =>
      resolveDispute(tx, { disputeId: disputeBad.id, adminId: userA.id, resolution: "PARTIAL_REFUND", refundMinor: 499_000, note: null }),
    )
    // fee = (1M − 499k) × 10% = 50,100 → kept = 500k − 499k − 50.1k < 0
    // → refused. (With held = subtotal and bps < 100%, kept is always
    // positive — this deposit+balance shape is the reachable edge.)
    check("refund swallowing tailor share refused", !res.ok && res.reason === "kept-share", JSON.stringify(res))
    // recover the fixture with a legal ruling so later math stays simple
    res = await db.$transaction((tx) =>
      resolveDispute(tx, { disputeId: disputeBad.id, adminId: userA.id, resolution: "FULL_REFUND", refundMinor: null, note: null }),
    )
    check("bad-refund fixture resolved with FULL instead", res.ok)

    // REDO
    const ordRedo = await mkOrder({ status: "IN_PROGRESS", paid: true })
    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordRedo.id, customerId: userC.id, reason: "rework requested", photos: [] }),
    )
    const disputeRedo = await db.dispute.findUniqueOrThrow({ where: { orderId: ordRedo.id } })
    const linesBeforeRedo = await db.ledgerEntry.count({ where: { orderId: ordRedo.id } })
    res = await db.$transaction((tx) =>
      resolveDispute(tx, { disputeId: disputeRedo.id, adminId: userA.id, resolution: "REDO", refundMinor: null, note: "tailor reworks the neckline" }),
    )
    check("REDO ruling ok", res.ok, JSON.stringify(res))
    check("order back to ADJUSTMENTS", (await db.order.findUniqueOrThrow({ where: { id: ordRedo.id } })).status === "ADJUSTMENTS")
    check("no money moved on REDO", (await db.ledgerEntry.count({ where: { orderId: ordRedo.id } })) === linesBeforeRedo)

    // ruling notifications — both parties (admin acted). Post-commit
    // helper invoked exactly as the action does.
    await notifyDisputeResolved(ordRelease.id, userA.id, "RELEASE", null)
    const resolvedNotes = await db.notification.findMany({
      where: { type: "dispute.resolved", userId: { in: [userC.id, userT.id] }, createdAt: { gte: testStarted } },
    })
    check("both parties notified of ruling", resolvedNotes.length === 2, `got ${resolvedNotes.length}`)

    // admin ruling note lands in the thread
    const adminThreadNotes = await db.disputeMessage.count({
      where: { disputeId: disputeRedo.id, role: "ADMIN" },
    })
    check("ruling note in thread", adminThreadNotes === 1, `got ${adminThreadNotes}`)

    // thread closes on resolve
    msg = await db.$transaction((tx) =>
      addDisputeMessage(tx, { disputeId: disputeRedo.id, authorId: userC.id, body: "post-ruling message", photos: [] }),
    )
    check("thread closed after resolve", !msg.ok && msg.reason === "resolved", JSON.stringify(msg))

    // dispute rate derives from OPENED disputes (5 opened: open/release/full/partial/redo + bad = 6)
    const profile = await db.tailorProfile.findUniqueOrThrow({ where: { id: T.id } })
    check("dispute rate recomputed (6/7 ≈ 0.86)", profile.disputeRate === 0.86, `got ${profile.disputeRate}`)

    check("ledger balanced after group 4", await ledgerBalances())

    // ------------------------------------------------------------------ 5
    console.log("\n5) REDO round-trip — pipeline resumes")
    await db.order.updateMany({ where: { id: ordRedo.id, status: "ADJUSTMENTS" }, data: { status: "READY_FOR_DELIVERY" } })
    await db.order.updateMany({
      where: { id: ordRedo.id, status: "READY_FOR_DELIVERY" },
      data: { status: "DELIVERED", autoReleaseAt: new Date(now + 72 * HOUR) },
    })
    const redoOutcome = await db.$transaction((tx) =>
      completeOrderAndRelease(tx, { orderId: ordRedo.id, actorId: userC.id, from: ["DELIVERED"] }),
    )
    check("rework completes through the normal path", redoOutcome === "released", JSON.stringify(redoOutcome))
    check("escrow drained exactly once", (await orderEscrowHeldMinor(ordRedo.id)) === 0)
    {
      const lines = await db.ledgerEntry.findMany({ where: { orderId: ordRedo.id } })
      const releases = lines.filter((l) => l.account === "ESCROW" && l.debitMinor > 0)
      check("exactly one escrow drain", releases.length === 1 && releases[0].debitMinor === 6_000_000)
    }

    // ------------------------------------------------------------------ 6
    console.log("\n6) sweep interplay (HTTP)")
    // Disputed DELIVERED + past-due autorelease must stay frozen.
    const ordFreeze = await mkOrder({ status: "DELIVERED", paid: true, autoReleasePast: true })
    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordFreeze.id, customerId: userC.id, reason: "frozen while disputed", photos: [] }),
    )
    check("freeze fixture disputed", out.ok)
    const sw1 = await fetch(SWEEP_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${CRON_SECRET}` },
    })
    check("sweep authorized → 200", sw1.status === 200, `got ${sw1.status}`)
    await sw1.json().catch(() => null)
    check(
      "disputed order NOT auto-released",
      (await db.order.findUniqueOrThrow({ where: { id: ordFreeze.id } })).status === "DISPUTED",
    )
    // Undisputed past-due DELIVERED completes on schedule…
    const ordAuto = await mkOrder({ status: "DELIVERED", paid: true, autoReleasePast: true })
    const sw2 = await fetch(SWEEP_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${CRON_SECRET}` },
    })
    await sw2.json().catch(() => null)
    check(
      "undisputed order auto-released by sweep",
      (await db.order.findUniqueOrThrow({ where: { id: ordAuto.id } })).status === "COMPLETED",
    )
    // …and can then no longer be disputed.
    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordAuto.id, customerId: userC.id, reason: "too late now", photos: [] }),
    )
    check("post-release open refused", !out.ok && out.reason === "not-eligible", JSON.stringify(out))
    // Unauthorized sweep
    const sw3 = await fetch(SWEEP_URL, { method: "POST", headers: { authorization: "Bearer wrong" } })
    check("sweep guards its secret", sw3.status === 401, `got ${sw3.status}`)

    check("ledger balanced after group 6", await ledgerBalances())

    // ------------------------------------------------------------------ 7
    console.log("\n7) evidence file signing + route")
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ])
    const stored = await saveBuffer("dispute", png, "image/png")
    const signed = signDisputeUrl(stored.url)
    const [_, exp, sig] = /exp=(\d+)&sig=([a-f0-9]{64})/.exec(signed)!
    check("sign → verify round trip", verifyDisputeSignature(stored.url, exp, sig))
    check("expired signature refused", !verifyDisputeSignature(stored.url, "1000", sig))
    check("tampered signature refused", !verifyDisputeSignature(stored.url, exp, "f".repeat(64)))
    check(
      "cross-domain signature refused (chat key ≠ dispute key)",
      !verifyChatSignature(stored.url, exp, sig),
    )
    // Route gates (no session in this script — that IS the no-cookie case).
    const noSig = await fetch(`http://localhost:3000${stored.url}`)
    check("no signature → 403", noSig.status === 403, `got ${noSig.status}`)
    const withSigNoSession = await fetch(`http://localhost:3000${signed}`)
    check("valid sig but no session → 403", withSigNoSession.status === 403, `got ${withSigNoSession.status}`)
    const traversal = await fetch("http://localhost:3000/api/files/dispute/..%2F..%2Fkyc%2Fdoc.pdf?exp=1&sig=x")
    check("traversal-shaped name → 404", traversal.status === 404, `got ${traversal.status}`)

    console.log("\n8) final invariant")
    check("global ledger balances", await ledgerBalances())
  } finally {
    // --- cleanup -----------------------------------------------------------
    await db.auditLog.deleteMany({ where: { actorId: { in: fixtureUserIds } } })
    await db.notification.deleteMany({
      where: { userId: { in: fixtureUserIds }, createdAt: { gte: testStarted } },
    })
    if (fixtureOrderIds.length > 0) {
      await db.ledgerEntry.deleteMany({ where: { orderId: { in: fixtureOrderIds } } })
      await db.payment.deleteMany({ where: { orderId: { in: fixtureOrderIds } } })
      await db.order.deleteMany({ where: { id: { in: fixtureOrderIds } } })
    }
    if (fixtureTailorId) {
      await db.tailorProfile.deleteMany({ where: { id: fixtureTailorId } })
    }
    await db.user.deleteMany({ where: { id: { in: fixtureUserIds } } })
    // Also purge fixture notifications that landed on seeded users? None:
    // every fixture notification went to fixture users only.
    console.log("\nfixtures cleaned up")
    console.log("global ledger balances:", await ledgerBalances())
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
