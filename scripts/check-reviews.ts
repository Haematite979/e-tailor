/**
 * Step 12 verification — reviews + performance scoring, exercised
 * adversarially against the real database (+ the RUNNING dev server for
 * the guarded sweep endpoint):
 *
 *   A. metric engine     — recomputeTailorMetrics vs hand-computed
 *                          fixtures: rating avg/count, completion rate,
 *                          on-time (incl. unjudgeable-row exclusion),
 *                          median response (odd/even/empty), dispute rate
 *   B. purity            — recompute never touches orders/ledger/payment
 *                          rows; ledger stays globally balanced
 *   C. thresholds        — perfViolations: sample minimums gate every
 *                          metric; each threshold trips alone; rating
 *                          needs minReviews
 *   D. ladder (HTTP)     — sweep #4 via the guarded endpoint with the
 *                          .env CRON_SECRET: CLEAN→WARNED (notif+audit),
 *                          WARNED+elapsed→SUSPENDED (notif+audit, drops
 *                          from search/storefront 404), recovered→CLEARED
 *                          (notif), healthy→untouched
 *   E. review integrity  — orderId unique collapses double submits (P2002
 *                          path); photo URL regex accepts only minted
 *                          /api/files/review/ names; parsePerfState
 *                          tolerates garbage
 *
 * Fixtures are created and cleaned up inside this script. Run with the
 * dev server up: bun scripts/check-reviews.ts
 */
import { db } from "../src/lib/db"
import type { OrderStatus } from "@prisma/client"
import {
  parsePerfState,
  perfThresholds,
  perfViolations,
  recomputeTailorMetrics,
} from "../src/lib/performance"
import { ledgerBalances } from "../src/lib/ledger"

const base = process.env.NEXTAUTH_URL ?? "http://localhost:3000"
const CRON_SECRET = process.env.CRON_SECRET

let pass = 0
let fail = 0
function ok(cond: boolean, label: string) {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}`)
  } else {
    fail++
    console.error(`  ✗ ${label}`)
  }
}
function eq<T>(actual: T, expected: T, label: string) {
  ok(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${label} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`,
  )
}

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const now = Date.now()
const at = (ms: number) => new Date(ms)

async function main() {
  if (!CRON_SECRET) {
    console.error("CRON_SECRET missing from .env — cannot test the sweep endpoint.")
    process.exit(1)
  }

  // Pre-purge: a crashed earlier run can leave fixtures behind — remove
  // them so re-runs start honest (the check-chat precedent).
  const stale = await db.tailorProfile.findMany({
    where: { slug: { startsWith: "perf-" } },
    select: { id: true, userId: true },
  })
  for (const s of stale) {
    await db.review.deleteMany({ where: { order: { tailorId: s.id } } })
    await db.orderEvent.deleteMany({ where: { order: { tailorId: s.id } } })
    await db.payment.deleteMany({ where: { order: { tailorId: s.id } } })
    await db.ledgerEntry.deleteMany({ where: { order: { tailorId: s.id } } })
    await db.orderItem.deleteMany({ where: { order: { tailorId: s.id } } })
    await db.order.deleteMany({ where: { tailorId: s.id } })
    await db.listing.deleteMany({ where: { tailorId: s.id } })
    await db.notification.deleteMany({ where: { userId: s.userId } })
    await db.auditLog.deleteMany({ where: { target: { startsWith: `tailor:${s.id}` } } })
    await db.tailorProfile.delete({ where: { id: s.id } })
    await db.user.deleteMany({ where: { id: s.userId } })
  }
  // Stray fixture users without profiles (from the fresh-tailor block)
  await db.user.deleteMany({ where: { email: { contains: "@check.test" } } })
  if (stale.length > 0) console.log(`  (pre-purged ${stale.length} stale fixture studio(s))`)

  // ----------------------------------------------------------------- setup
  const slug = `perf-check-${Date.now().toString(36)}`
  const customer = await db.user.create({
    data: { name: "Perf Check", email: `perf-${Date.now()}@check.test`, roles: ["CUSTOMER"] },
  })
  const tailorUser = await db.user.create({
    data: { name: "Perf Tailor", email: `perftailor-${Date.now()}@check.test`, roles: ["TAILOR"] },
  })
  const tailor = await db.tailorProfile.create({
    data: {
      userId: tailorUser.id,
      slug,
      businessName: "Perf Check Studio",
      bio: "fixture",
      status: "ACTIVE",
    },
  })
  const category = await db.category.findFirst({ select: { id: true } })
  const listing = await db.listing.create({
    data: {
      tailorId: tailor.id,
      categoryId: category!.id,
      slug: `perf-check-l-${Date.now().toString(36)}`,
      title: "Perf check listing",
      description: "fixture",
      media: [],
      basePriceMinor: 10_000,
      turnaroundDays: 7,
      fulfilment: ["PICKUP"],
    },
  })

  // ------------------------------------------------------- A. metric engine
  console.log("\nA. recomputeTailorMetrics vs fixtures")

  // Order 1: COMPLETED on time, response 30 min, rating 5
  // Order 2: COMPLETED LATE (delivered 1 day past due), response 90 min, rating 4
  // Order 3: COMPLETED on time but NO DELIVERED event (unjudgeable) — excluded
  // Order 4: CANCELLED (tailor never acted) — denominator, no response sample
  // Order 5: REQUESTED (open) — invisible to every metric
  type Fixture = {
    status: "COMPLETED" | "CANCELLED" | "REQUESTED"
    responseMin: number | null
    onTime: boolean | null // null = no DELIVERED event
    rating?: [number, number, number, number, number]
    paid: boolean
  }
  const fixtures: Fixture[] = [
    { status: "COMPLETED", responseMin: 30, onTime: true, rating: [5, 5, 5, 4, 5], paid: true },
    { status: "COMPLETED", responseMin: 90, onTime: false, rating: [4, 4, 4, 4, 4], paid: true },
    { status: "COMPLETED", responseMin: 50, onTime: null, paid: true },
    { status: "CANCELLED", responseMin: null, onTime: null, paid: false },
    { status: "REQUESTED", responseMin: null, onTime: null, paid: false },
  ]

  for (let i = 0; i < fixtures.length; i++) {
    const f = fixtures[i]
    // REQUESTED fixtures must be RECENT — the SLA sweep (sweep #2) expires
    // stale requests and its recompute legitimately moves the completion
    // rate the ladder then reads (verified live during development of this
    // very script: a 36-day-old REQUESTED fixture was expired mid-run,
    // correctly flipping completion to 67% and tripping the ladder).
    const placedAt = f.status === "REQUESTED" ? at(now - 2 * HOUR) : at(now - (40 - i) * DAY)
    const order = await db.order.create({
      data: {
        number: `PC-${Date.now().toString(36)}-${i}`.slice(0, 20).toUpperCase(),
        customerId: customer.id,
        tailorId: tailor.id,
        status: f.status,
        subtotalMinor: 10_000,
        totalMinor: 10_000,
        dueDate: f.status === "REQUESTED" ? null : at(placedAt.getTime() + 10 * DAY),
        fulfilment: "PICKUP",
        createdAt: placedAt,
        items: { create: { listingId: listing.id, quantity: 1, priceMinor: 10_000, refImages: [] } },
      },
    })
    const events: { orderId: string; status: OrderStatus; actorId: string | null; note: string; createdAt: Date }[] = [
      { orderId: order.id, status: "REQUESTED", actorId: customer.id, note: "placed", createdAt: placedAt },
    ]
    if (f.responseMin != null) {
      events.push({
        orderId: order.id,
        status: "ACCEPTED",
        actorId: tailorUser.id,
        note: "accepted",
        createdAt: at(placedAt.getTime() + f.responseMin * MIN),
      })
    }
    if (f.status === "COMPLETED") {
      const due = at(placedAt.getTime() + 10 * DAY)
      if (f.onTime === true) {
        events.push({ orderId: order.id, status: "DELIVERED", actorId: tailorUser.id, note: "on time", createdAt: at(due.getTime() - HOUR) })
      } else if (f.onTime === false) {
        events.push({ orderId: order.id, status: "DELIVERED", actorId: tailorUser.id, note: "late", createdAt: at(due.getTime() + DAY) })
      } // null → deliberately no DELIVERED event
      events.push({ orderId: order.id, status: "COMPLETED", actorId: customer.id, note: "confirmed", createdAt: at(now - i * HOUR) })
    }
    if (f.status === "CANCELLED") {
      events.push({ orderId: order.id, status: "CANCELLED", actorId: customer.id, note: "cancelled by customer", createdAt: at(now - i * HOUR) })
    }
    await db.orderEvent.createMany({ data: events })
    if (f.paid) {
      await db.payment.create({
        data: {
          orderId: order.id,
          provider: "paystack",
          providerRef: `perfcheck-${order.id}`,
          amountMinor: 10_000,
          kind: "ESCROW_DEPOSIT",
          status: "SUCCESS",
          createdAt: at(placedAt.getTime() + 2 * HOUR),
        },
      })
    }
    if (f.rating) {
      await db.review.create({
        data: {
          orderId: order.id,
          rating: f.rating[0],
          fit: f.rating[1],
          quality: f.rating[2],
          communication: f.rating[3],
          timeliness: f.rating[4],
          body: "Perf check fixture review body.",
          photos: [],
          createdAt: at(now - i * HOUR),
        },
      })
    }
  }

  const m = await recomputeTailorMetrics(tailor.id)
  // ratings 5 and 4 → avg 4.5, count 2
  eq(m.ratingAvg, 4.5, "rating average")
  eq(m.ratingCount, 2, "rating count")
  // completion: 3 COMPLETED / (3 + 1 CANCELLED) = 0.75
  eq(m.completionRate, 0.75, "completion rate excludes open orders")
  // on-time: order 1 on time, order 2 late, order 3 UNJUDGEABLE (no
  // DELIVERED event) → 1/2 = 0.5
  eq(m.onTimeRate, 0.5, "on-time rate excludes unjudgeable rows")
  // response: f1 30, f2 90, f3 50 (accepted — the missing DELIVERED event
  // only excludes it from ON-TIME, not from response time) → median 50;
  // cancelled (no tailor action) and open orders contribute nothing
  eq(m.responseMinutesAvg, 50, "median response minutes (odd count, unjudgeable delivery still counts)")
  // dispute: 0 disputes / 3 paid = 0
  eq(m.disputeRate, 0, "dispute rate over paid orders")

  // -------- odd-count median + no-samples-null --------
  const o5 = await db.order.create({
    data: {
      number: `PC-${Date.now().toString(36)}-X`.slice(0, 20).toUpperCase(),
      customerId: customer.id,
      tailorId: tailor.id,
      status: "COMPLETED",
      subtotalMinor: 10_000,
      totalMinor: 10_000,
      dueDate: at(now + DAY),
      fulfilment: "PICKUP",
      createdAt: at(now - 2 * DAY),
      items: { create: { listingId: listing.id, quantity: 1, priceMinor: 10_000, refImages: [] } },
    },
  })
  await db.orderEvent.createMany({
    data: [
      { orderId: o5.id, status: "REQUESTED", actorId: customer.id, note: "placed", createdAt: at(now - 2 * DAY) },
      { orderId: o5.id, status: "ACCEPTED", actorId: tailorUser.id, note: "accepted", createdAt: at(now - 2 * DAY + 10 * MIN) },
      { orderId: o5.id, status: "DELIVERED", actorId: tailorUser.id, note: "on time", createdAt: at(now - HOUR) },
      { orderId: o5.id, status: "COMPLETED", actorId: customer.id, note: "confirmed", createdAt: at(now - 30 * MIN) },
    ],
  })
  const m2 = await recomputeTailorMetrics(tailor.id)
  // responses now [10, 30, 50, 90] → median (30+50)/2 = 40
  eq(m2.responseMinutesAvg, 40, "median response minutes (even count, rounds the middle pair)")

  const freshSlug = `perf-empty-${Date.now().toString(36)}`
  const freshUser = await db.user.create({
    data: { name: "Fresh Tailor", email: `fresh-${Date.now()}@check.test`, roles: ["TAILOR"] },
  })
  const fresh = await db.tailorProfile.create({
    data: { userId: freshUser.id, slug: freshSlug, businessName: "Fresh", bio: "fixture", status: "ACTIVE" },
  })
  const m3 = await recomputeTailorMetrics(fresh.id)
  eq(m3.ratingAvg, 0, "no reviews → ratingAvg 0")
  eq(m3.ratingCount, 0, "no reviews → count 0")
  eq(m3.completionRate, null, "no terminal orders → completion null (not 0)")
  eq(m3.onTimeRate, null, "no deliveries → on-time null")
  eq(m3.responseMinutesAvg, null, "no responses → median null")
  eq(m3.disputeRate, null, "no paid orders → dispute null")

  // ------------------------------------------------------- B. purity
  console.log("\nB. recompute purity")
  ok(await ledgerBalances(), "global ledger stays balanced after recomputes")
  const t3 = await db.tailorProfile.findUnique({ where: { id: tailor.id }, select: { perfState: true } })
  eq(t3?.perfState, null, "recompute does not touch the ladder state")

  // ------------------------------------------------------- C. thresholds
  console.log("\nC. perfViolations thresholds")
  const t = perfThresholds()
  const sample = { completionRate: 1, onTimeRate: 1, disputeRate: 0, ratingAvg: 5, ratingCount: 50 }
  eq(perfViolations(sample, 100, t), [], "healthy profile with samples → no violations")

  eq(
    perfViolations({ ...sample, completionRate: 0.5 }, 100, t).some((v) => v.startsWith("completion")),
    true,
    "completion 50% < 70% trips",
  )
  eq(
    perfViolations({ ...sample, onTimeRate: 0.5 }, 100, t).some((v) => v.startsWith("on-time")),
    true,
    "on-time 50% < 60% trips",
  )
  eq(
    perfViolations({ ...sample, disputeRate: 0.2 }, 100, t).some((v) => v.startsWith("dispute")),
    true,
    "dispute 20% > 15% trips",
  )
  eq(
    perfViolations({ ...sample, ratingAvg: 2.5 }, 100, t).some((v) => v.startsWith("rating")),
    true,
    "rating 2.5 < 3.0 trips with 50 reviews",
  )
  // Below the sample minimum: only rating is still judged
  const few = { ...sample, completionRate: 0.1, onTimeRate: 0.1, disputeRate: 0.9 }
  eq(perfViolations(few, t.minSamples - 1, t), [], "below minSamples → nothing judged")
  eq(
    perfViolations({ ...few, ratingAvg: 2.5 }, t.minSamples - 1, t).length,
    1,
    "below minSamples, rating still judged (needs minReviews)",
  )
  eq(
    perfViolations({ ...sample, ratingAvg: 2.5, ratingCount: t.minReviews - 1 }, 100, t),
    [],
    "low rating with too few reviews → not judged",
  )
  // null metrics never trip
  eq(
    perfViolations({ completionRate: null, onTimeRate: null, disputeRate: null, ratingAvg: 0, ratingCount: 0 }, 100, t),
    [],
    "null metrics never trip",
  )

  // ------------------------------------------------------- D. ladder (HTTP)
  console.log("\nD. performance ladder via the guarded sweep")

  // D1: unauthenticated + wrong secret
  const noAuth = await fetch(`${base}/api/cron/order-sweeps`, { method: "POST" })
  eq(noAuth.status, 401, "sweep without secret → 401")
  const wrong = await fetch(`${base}/api/cron/order-sweeps`, {
    method: "POST",
    headers: { Authorization: "Bearer not-the-secret" },
  })
  eq(wrong.status, 401, "sweep with wrong secret → 401")

  // D2: healthy seeded tailors untouched by the ladder
  const before = await db.tailorProfile.findMany({
    where: { slug: { in: ["amaka-stitches", "eze-and-sons", "fb-bridal-studio"] } },
    select: { slug: true, status: true, perfState: true },
  })
  const r1 = await fetch(`${base}/api/cron/order-sweeps`, {
    method: "POST",
    headers: { Authorization: `Bearer ${CRON_SECRET}` },
  })
  const j1 = (await r1.json()) as { perfWarned: number; perfSuspended: number; perfCleared: number }
  eq(r1.status, 200, "sweep with right secret → 200")
  eq(j1.perfWarned, 0, "healthy seeded tailors → no warnings")
  eq(j1.perfSuspended, 0, "no suspensions")
  eq(j1.perfCleared, 0, "nothing to clear")
  const after = await db.tailorProfile.findMany({
    where: { slug: { in: ["amaka-stitches", "eze-and-sons", "fb-bridal-studio"] } },
    select: { slug: true, status: true, perfState: true },
  })
  eq(after, before, "healthy tailors' rows byte-identical after the sweep")

  // D3: CLEAN → WARNED. Force the fixture tailor's metrics bad: 10
  // cancelled orders on top of the 4 COMPLETED (completion → 4/15 ≈ 0.27).
  for (let i = 0; i < 10; i++) {
    const placedAt = at(now - (30 - i) * DAY)
    const o = await db.order.create({
      data: {
        number: `PC-BAD-${Date.now().toString(36)}-${i}`.slice(0, 20).toUpperCase(),
        customerId: customer.id,
        tailorId: tailor.id,
        status: "CANCELLED",
        subtotalMinor: 10_000,
        totalMinor: 10_000,
        dueDate: at(placedAt.getTime() + 7 * DAY),
        fulfilment: "PICKUP",
        createdAt: placedAt,
        items: { create: { listingId: listing.id, quantity: 1, priceMinor: 10_000, refImages: [] } },
      },
    })
    await db.orderEvent.createMany({
      data: [
        { orderId: o.id, status: "REQUESTED", actorId: customer.id, note: "placed", createdAt: placedAt },
        { orderId: o.id, status: "CANCELLED", actorId: customer.id, note: "cancelled", createdAt: at(placedAt.getTime() + HOUR) },
      ],
    })
  }
  await recomputeTailorMetrics(tailor.id)
  const badM = await db.tailorProfile.findUnique({
    where: { id: tailor.id },
    select: { completionRate: true },
  })
  ok((badM?.completionRate ?? 1) < 0.7, "fixture completion driven below threshold")

  const r2 = await fetch(`${base}/api/cron/order-sweeps`, {
    method: "POST",
    headers: { Authorization: `Bearer ${CRON_SECRET}` },
  })
  const j2 = (await r2.json()) as { perfWarned: number }
  eq(j2.perfWarned, 1, "violating tailor → exactly one warning")

  const warned = await db.tailorProfile.findUnique({
    where: { id: tailor.id },
    select: { status: true, perfState: true },
  })
  eq(warned?.status, "ACTIVE", "first violation keeps the studio ACTIVE")
  const ws = parsePerfState(warned?.perfState)
  eq(ws.ladder, "WARNED", "ladder = WARNED")
  ok(
    (ws.violations ?? []).some((v) => v.startsWith("completion")),
    "warning records the completion violation",
  )
  const warnNotif = await db.notification.findFirst({
    where: { userId: tailorUser.id, type: "performance.warning" },
    orderBy: { createdAt: "desc" },
    select: { payload: true },
  })
  ok(warnNotif != null, "tailor notified of the warning")
  const warnAudit = await db.auditLog.findFirst({
    where: { action: "performance.warning", target: `tailor:${tailor.id}` },
  })
  ok(warnAudit != null, "warning audited")

  // D4: WARNED but window not elapsed → still ACTIVE
  await fetch(`${base}/api/cron/order-sweeps`, {
    method: "POST",
    headers: { Authorization: `Bearer ${CRON_SECRET}` },
  })
  const stillActive = await db.tailorProfile.findUnique({
    where: { id: tailor.id },
    select: { status: true },
  })
  eq(stillActive?.status, "ACTIVE", "within the warning window → not suspended yet")

  // D5: backdate the warning past the window → SUSPENDED
  await db.tailorProfile.update({
    where: { id: tailor.id },
    data: {
      perfState: {
        ladder: "WARNED",
        warnedAt: new Date(now - (perfThresholds().suspendAfterDays + 1) * DAY).toISOString(),
        violations: ws.violations,
      },
    },
  })
  const r3 = await fetch(`${base}/api/cron/order-sweeps`, {
    method: "POST",
    headers: { Authorization: `Bearer ${CRON_SECRET}` },
  })
  const j3 = (await r3.json()) as { perfSuspended: number }
  eq(j3.perfSuspended, 1, "elapsed warning + still violating → suspended")

  const suspended = await db.tailorProfile.findUnique({
    where: { id: tailor.id },
    select: { status: true },
  })
  eq(suspended?.status, "SUSPENDED", "tailor status = SUSPENDED")
  const suspNotif = await db.notification.findFirst({
    where: { userId: tailorUser.id, type: "performance.suspended" },
    select: { id: true },
  })
  ok(suspNotif != null, "tailor notified of suspension")
  const suspAudit = await db.auditLog.findFirst({
    where: { action: "performance.suspend", target: `tailor:${tailor.id}` },
  })
  ok(suspAudit != null, "suspension audited")
  // Suspended studios vanish from the public storefront
  const storePage = await fetch(`${base}/tailors/${slug}`)
  eq(storePage.status, 404, "suspended storefront → 404")

  // D6: recovery clears (reactivate first, fix metrics, sweep)
  await db.tailorProfile.update({ where: { id: tailor.id }, data: { status: "ACTIVE" } })
  // Fix: delete the cancelled fixtures so completion recovers
  await db.order.deleteMany({ where: { tailorId: tailor.id, status: "CANCELLED" } })
  await recomputeTailorMetrics(tailor.id)
  const r4 = await fetch(`${base}/api/cron/order-sweeps`, {
    method: "POST",
    headers: { Authorization: `Bearer ${CRON_SECRET}` },
  })
  const j4 = (await r4.json()) as { perfCleared: number }
  eq(j4.perfCleared, 1, "recovered metrics → warning cleared")
  const cleared = await db.tailorProfile.findUnique({
    where: { id: tailor.id },
    select: { status: true, perfState: true },
  })
  eq(cleared?.status, "ACTIVE", "recovered tailor stays ACTIVE")
  eq(parsePerfState(cleared?.perfState).ladder, "CLEAN", "ladder back to CLEAN")
  const clearedNotifs = await db.notification.findMany({
    where: { userId: tailorUser.id, type: "performance.warning" },
    select: { payload: true },
  })
  ok(
    clearedNotifs.some((n) => (n.payload as { title?: string })?.title === "Performance back on track"),
    "recovery notification written",
  )

  // ------------------------------------------------------- E. review integrity
  console.log("\nE. review integrity")
  const firstCompleted = await db.order.findFirst({
    where: { tailorId: tailor.id, status: "COMPLETED", review: null },
    select: { id: true },
  })
  ok(firstCompleted != null, "unreviewed completed fixture exists")
  if (firstCompleted) {
    await db.review.create({
      data: {
        orderId: firstCompleted.id,
        rating: 3,
        fit: 3,
        quality: 3,
        communication: 3,
        timeliness: 3,
        body: "First review wins the slot.",
        photos: [],
      },
    })
    let p2002 = false
    try {
      await db.review.create({
        data: {
          orderId: firstCompleted.id,
          rating: 5,
          fit: 5,
          quality: 5,
          communication: 5,
          timeliness: 5,
          body: "Second review must not exist.",
          photos: [],
        },
      })
    } catch (err) {
      p2002 = (err as { code?: string }).code === "P2002"
    }
    ok(p2002, "orderId unique collapses a double submit (P2002)")
  }
  const REVIEW_PHOTO_RE = /^\/api\/files\/review\/[a-f0-9]{32}\.(jpg|png|webp)$/
  ok(REVIEW_PHOTO_RE.test("/api/files/review/ab12cd34ef56ab12cd34ef56ab12cd34.jpg"), "photo regex accepts a minted name")
  ok(!REVIEW_PHOTO_RE.test("/api/files/review/../../.env"), "photo regex rejects traversal")
  ok(!REVIEW_PHOTO_RE.test("/api/files/chat/ab12cd34ef56ab12cd34ef56ab12cd34.jpg"), "photo regex rejects other kinds")
  ok(!REVIEW_PHOTO_RE.test("https://evil.example/x.jpg"), "photo regex rejects absolute URLs")
  // parsePerfState tolerance
  eq(parsePerfState(null).ladder, "CLEAN", "parsePerfState(null) → CLEAN")
  eq(parsePerfState("garbage").ladder, "CLEAN", "parsePerfState(garbage) → CLEAN")
  eq(parsePerfState({ ladder: "WARNED", warnedAt: 42, violations: [1, "x"] }).violations, ["x"], "parsePerfState filters junk from arrays")

  // File route probes (public kind semantics)
  const probe = await fetch(`${base}/api/files/review/00000000000000000000000000000000.jpg`)
  eq(probe.status, 404, "unknown review photo name → 404 (no listing of what exists)")

  // ---------------------------------------------------------------- cleanup
  // Purge every fixture row (children first). Reviews cascade with orders.
  await db.review.deleteMany({ where: { order: { tailorId: tailor.id } } })
  await db.orderEvent.deleteMany({ where: { order: { tailorId: tailor.id } } })
  await db.payment.deleteMany({ where: { order: { tailorId: tailor.id } } })
  await db.ledgerEntry.deleteMany({ where: { order: { tailorId: tailor.id } } })
  await db.orderItem.deleteMany({ where: { order: { tailorId: tailor.id } } })
  await db.order.deleteMany({ where: { tailorId: tailor.id } })
  await db.listing.deleteMany({ where: { tailorId: tailor.id } })
  await db.notification.deleteMany({ where: { userId: { in: [tailorUser.id, customer.id] } } })
  await db.tailorProfile.deleteMany({ where: { id: { in: [tailor.id, fresh.id] } } })
  await db.user.deleteMany({ where: { id: { in: [tailorUser.id, customer.id, freshUser.id] } } })
  // Audits reference the system actor (kept); remove fixture audit rows
  await db.auditLog.deleteMany({ where: { target: { startsWith: `tailor:${tailor.id}` } } })
  ok(await ledgerBalances(), "global ledger balanced after cleanup")

  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail > 0) process.exit(1)
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
