/**
 * Custom request board verification (post-spec feature, D-112) — the
 * conversion orchestrator exercised adversarially against the real
 * database (+ the RUNNING server for the guarded sweep endpoint):
 *
 *   A. bounds & shapes     — exported constants agree; image regex rejects
 *                            foreign paths
 *   B. conversion          — unknown request / cross-request bid rejected;
 *                            happy path creates the inactive anchor listing,
 *                            a REQUESTED order at the bid price with the
 *                            brief's photos on OrderItem.refImages, an
 *                            ACCEPTED quote and a narrating event; fabric
 *                            EITHER collapses to null; the ledger is
 *                            UNTOUCHED (the board never moves money)
 *   C. sweep endpoint      — no/wrong secret 401; fresh briefs untouched;
 *                            stale briefs EXPIRED with bids declined and
 *                            customer + bidders notified exactly once
 *   D. invariants          — global ledger DR == CR after every group
 *
 * Fixtures are created and cleaned up inside this script. Run with the
 * server up: bun scripts/check-requests.ts
 */
import { db } from "../src/lib/db"
import {
  BID_MAX_MINOR,
  BID_MIN_MINOR,
  MAX_REF_IMAGES,
  REQUEST_IMAGE_RE,
  convertAwardedRequestToOrder,
  requestExpiryDays,
} from "../src/lib/requests"
import { ledgerBalances } from "../src/lib/ledger"

const SWEEP_URL = "http://localhost:3000/api/cron/order-sweeps"
const CRON_SECRET = process.env.CRON_SECRET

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

async function invariantLedger(tag: string) {
  check(`ledger balances globally (${tag})`, await ledgerBalances())
}

async function main() {
  const customer = await db.user.findUnique({
    where: { email: "ngozi@etailor.test" },
    select: { id: true },
  })
  const [amaka, chinedu] = await Promise.all([
    db.tailorProfile.findUnique({ where: { slug: "amaka-stitches" }, select: { id: true } }),
    db.tailorProfile.findUnique({ where: { slug: "eze-and-sons" }, select: { id: true } }),
  ])
  const category = await db.category.findUnique({
    where: { slug: "dresses" },
    select: { id: true },
  })
  if (!customer || !amaka || !chinedu || !category) {
    throw new Error("seed data missing (ngozi / active tailors / dresses category)")
  }
  if (!CRON_SECRET) throw new Error("CRON_SECRET missing from env — add it to .env")

  const runStart = new Date()

  const customerId = customer.id
  const categoryId = category.id

  const createdRequestIds: string[] = []
  const createdOrderIds: string[] = []
  const createdListingIds: string[] = []

  async function mkBrief(
    title: string,
    args: Partial<{ status: "OPEN" | "CLOSED" | "EXPIRED" | "AWARDED"; expiresAt: Date }> = {},
  ) {
    const brief = await db.customRequest.create({
      data: {
        customerId,
        categoryId,
        title,
        description: "Verification fixture brief — describe the job in enough detail.",
        budgetMinor: 100_000,
        currency: "NGN",
        fabricSource: "CUSTOMER",
        refImages: [],
        status: args.status ?? "OPEN",
        expiresAt: args.expiresAt ?? new Date(Date.now() + 7 * 24 * 3600_000),
      },
    })
    createdRequestIds.push(brief.id)
    return brief
  }

  async function mkBid(requestId: string, tailorId: string, amountMinor = 95_000) {
    return db.bid.create({
      data: {
        requestId,
        tailorId,
        amountMinor,
        currency: "NGN",
        turnaroundDays: 10,
        note: "Fixture bid",
        status: "PENDING",
      },
    })
  }

  const cleanup = async () => {
    for (const orderId of createdOrderIds) {
      await db.ledgerEntry.deleteMany({ where: { orderId } })
      await db.payment.deleteMany({ where: { orderId } })
      await db.quote.deleteMany({ where: { orderId } })
      await db.milestone.deleteMany({ where: { orderId } })
      await db.orderEvent.deleteMany({ where: { orderId } })
      await db.orderItem.deleteMany({ where: { orderId } })
      await db.order.deleteMany({ where: { id: orderId } })
    }
    for (const listingId of createdListingIds) {
      await db.listing.deleteMany({ where: { id: listingId } })
    }
    for (const requestId of createdRequestIds) {
      await db.customRequest.deleteMany({ where: { id: requestId } })
    }
    // Expiry notifications written during THIS run (both recipients).
    await db.notification.deleteMany({
      where: { type: "request.expired", createdAt: { gte: runStart } },
    })
  }

  try {
    // ── A. Bounds & shapes ─────────────────────────────────────────────
    console.log("\nA. bounds & shapes")
    check("bid floor is ₦500", BID_MIN_MINOR === 50_000)
    check("bid ceiling is ₦1,000,000", BID_MAX_MINOR === 100_000_000)
    check("ref-image cap is 6", MAX_REF_IMAGES === 6)
    check(
      "expiry window clamps into 3–60 (default 14)",
      requestExpiryDays() >= 3 && requestExpiryDays() <= 60,
    )
    check(
      "image regex accepts a well-formed request upload",
      REQUEST_IMAGE_RE.test(`/api/files/request/${"a".repeat(32)}.jpg`),
    )
    check("image regex rejects milestone paths", !REQUEST_IMAGE_RE.test("/api/files/milestone/abc.jpg"))
    check("image regex rejects traversal", !REQUEST_IMAGE_RE.test("/api/files/request/../../etc/passwd.jpg"))

    // ── B. Conversion ──────────────────────────────────────────────────
    console.log("\nB. conversion orchestrator")
    const missing = await convertAwardedRequestToOrder(db, {
      requestId: "nonexistent-request",
      bidId: "nonexistent-bid",
      actorId: customer.id,
    })
    check("unknown request rejected", !missing.ok)

    const crossBrief = await mkBrief("Cross-request probe")
    const otherBrief = await mkBrief("Other brief")
    const otherBid = await mkBid(otherBrief.id, amaka.id)
    const cross = await convertAwardedRequestToOrder(db, {
      requestId: crossBrief.id,
      bidId: otherBid.id,
      actorId: customer.id,
    })
    check("bid from another request rejected", !cross.ok, String(cross.ok ? "" : cross.error))

    invariantLedger("pre-conversion")

    const brief = await mkBrief("Conversion happy-path brief")
    await db.customRequest.update({
      where: { id: brief.id },
      data: {
        refImages: ["/img/portfolio/ankara-dress.svg"],
        fabricSource: "EITHER",
        measurements: {
          label: "Me",
          unit: "cm",
          data: { bust: 88, waist: 70 },
          sourceProfileId: null,
        },
      },
    })
    const winningBid = await mkBid(brief.id, amaka.id, 120_000)
    const losingBid = await mkBid(brief.id, chinedu.id, 140_000)

    const conv = await convertAwardedRequestToOrder(db, {
      requestId: brief.id,
      bidId: winningBid.id,
      actorId: customer.id,
    })
    check("conversion succeeds", conv.ok, conv.ok ? "" : conv.error)
    if (conv.ok) {
      createdOrderIds.push(conv.orderId)
      createdListingIds.push(conv.listingId)

      const order = await db.order.findUnique({
        where: { id: conv.orderId },
        include: { items: true, quotes: true, events: true },
      })
      check("order exists at REQUESTED", order?.status === "REQUESTED")
      check("order total equals the bid price", order?.totalMinor === 120_000)
      check("no delivery fee, no discount", order?.deliveryFeeMinor === 0 && order?.discountMinor === 0)
      check("neutral hand-over default (PICKUP)", order?.fulfilment === "PICKUP")
      check("measurement snapshot adopted verbatim", (order?.measurementSnapshot as { label?: string } | null)?.label === "Me")
      check("exactly one item anchored to the synthetic listing", order?.items.length === 1 && order.items[0].listingId === conv.listingId)
      check("brief photos landed on OrderItem.refImages", Array.isArray(order?.items[0].refImages) && (order.items[0].refImages as string[])[0] === "/img/portfolio/ankara-dress.svg")
      check("fabric EITHER collapsed to null (to be agreed)", order?.items[0].fabricSource === null)
      check("quote recorded as ACCEPTED at the bid amount", order?.quotes.length === 1 && order.quotes[0].status === "ACCEPTED" && order.quotes[0].amountMinor === 120_000)
      check("narrating event exists", order?.events.some((e) => (e.note ?? "").includes("request board")) === true)

      const listing = await db.listing.findUnique({ where: { id: conv.listingId } })
      check("anchor listing is INACTIVE (never searchable)", listing?.active === false)
      check("anchor listing carries the brief's category + tailor", listing?.categoryId === category.id && listing?.tailorId === amaka.id)
      check("anchor listing price equals the bid", listing?.basePriceMinor === 120_000)

      const held = await db.ledgerEntry.aggregate({
        where: { orderId: conv.orderId, account: "ESCROW" },
        _sum: { debitMinor: true, creditMinor: true },
      })
      check("NO escrow moved at award (board holds no money)", (held._sum.creditMinor ?? 0) === 0)
    }
    invariantLedger("post-conversion")

    // ── C. Sweep endpoint ──────────────────────────────────────────────
    console.log("\nC. sweep endpoint (request expiry)")
    const noAuth = await fetch(SWEEP_URL, { method: "POST" })
    check("no secret → 401", noAuth.status === 401)
    const badAuth = await fetch(SWEEP_URL, {
      method: "POST",
      headers: { authorization: "Bearer wrong-secret" },
    })
    check("wrong secret → 401", badAuth.status === 401)

    const freshBrief = await mkBrief("Fresh brief — must survive the sweep")
    const staleBrief = await mkBrief("Stale brief — must expire", {
      expiresAt: new Date(Date.now() - 3600_000),
    })
    const staleBid = await mkBid(staleBrief.id, amaka.id)

    const run = await fetch(SWEEP_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${CRON_SECRET}` },
    })
    check("correct secret → 200", run.status === 200)
    const runJson = (await run.json()) as { requestsExpired?: number }
    check("sweep reports the expiry", typeof runJson.requestsExpired === "number")

    const freshAfter = await db.customRequest.findUnique({ where: { id: freshBrief.id } })
    check("fresh brief untouched", freshAfter?.status === "OPEN")

    const staleAfter = await db.customRequest.findUnique({ where: { id: staleBrief.id } })
    check("stale brief EXPIRED", staleAfter?.status === "EXPIRED")
    const bidAfter = await db.bid.findUnique({ where: { id: staleBid.id } })
    check("its pending bid declined", bidAfter?.status === "DECLINED")

    const customerNote = await db.notification.findFirst({
      where: { userId: customer.id, type: "request.expired", createdAt: { gte: runStart } },
      orderBy: { createdAt: "desc" },
    })
    const amakaUser = (await db.tailorProfile.findUnique({ where: { id: amaka.id }, select: { userId: true } }))!.userId
    const amakaNote = await db.notification.findFirst({
      where: { userId: amakaUser, type: "request.expired", createdAt: { gte: runStart } },
      orderBy: { createdAt: "desc" },
    })
    check("customer notified of the expiry", customerNote != null)
    check("waiting bidder notified of the expiry", amakaNote != null)

    // Re-run: the conditional flip must no-op — no second expiry, no
    // second notification wave.
    const notesAfterRun1 = await db.notification.count({
      where: { type: "request.expired", createdAt: { gte: runStart } },
    })
    const run2 = await fetch(SWEEP_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${CRON_SECRET}` },
    })
    const run2Json = (await run2.json()) as { requestsExpired?: number }
    const notesAfterRun2 = await db.notification.count({
      where: { type: "request.expired", createdAt: { gte: runStart } },
    })
    check(
      "re-run is idempotent (no second expiry, no second notify)",
      (run2Json.requestsExpired ?? 1) === 0 && notesAfterRun2 === notesAfterRun1,
    )

    invariantLedger("after sweep")
  } finally {
    await cleanup()
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exitCode = 1
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await db.$disconnect()
  })
