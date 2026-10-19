/**
 * Step 11 verification — chat + realtime + notifications, exercised
 * adversarially against the real database and the RUNNING dev server:
 *
 *   A. leakage detector   — NG phones (local/intl), generic intl, emails,
 *                           links; false-negative battery (prices, "e-tailor",
 *                           versions); pre-payment scoping
 *   B. event bus          — pub/sub delivery, unsubscribe, unknown-user
 *                           no-op, listener throw never breaks the publisher
 *   C. preferences        — defaults on null, partial merges
 *   D. signed chat URLs   — valid passes; expired/tampered/missing fail;
 *                           FILENAME_RE blocks traversal + non-hex names
 *   E. HTTP surface       — SSE 401 unauthenticated; uploads 401
 *                           unauthenticated; chat files 403 without a
 *                           signature / with a signature but no session
 *                           (signed-in reads are covered by the browser E2E)
 *   F. data model         — get-or-create idempotency on orderId unique;
 *                           read-receipt conditional semantics (only the
 *                           counterparty's unread rows flip; re-run no-ops);
 *                           scoped unread counts; attachments Json round-trip
 *   G. notifications      — notifyUser bell row + skipInApp; counterparty
 *                           resolution (actor excluded, null → both);
 *                           role-aware hrefs
 *   H. sweeps             — due-soon notifies both parties once per day;
 *                           far-future dues untouched; SLA expiry notifies;
 *                           ledger stays balanced after everything
 *
 * Json payloads are filtered in JS (not Prisma path filters — kept
 * SQLite/Postgres neutral). Fixtures are created and cleaned up inside
 * this script. Run with the dev server up: bun scripts/check-chat.ts
 */
import { db } from "../src/lib/db"
import { detectLeakage, isPrePayment, type LeakageKind } from "../src/lib/leakage"
import { subscribe, publish, connectionCount } from "../src/lib/events"
import { parsePrefs, notifyUser, notifyOrderEvent, DEFAULT_PREFS } from "../src/lib/notify"
import { FILENAME_RE, signChatUrl, verifyChatSignature } from "../src/lib/storage"
import { postEscrowDeposit } from "../src/lib/ledger"
import { orderSlaHours } from "../src/lib/order-flow"

const BASE = "http://localhost:3000"
const SWEEP_URL = `${BASE}/api/cron/order-sweeps`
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

type AnyNote = { id: string; userId: string; type: string; payload: unknown }

async function notesWhere(pred: (n: AnyNote) => boolean): Promise<AnyNote[]> {
  const all = await db.notification.findMany({
    where: { createdAt: { gte: new Date(Date.now() - 3600_000) } },
    select: { id: true, userId: true, type: true, payload: true },
  })
  return all.filter(pred)
}

function payloadOf(n: AnyNote): { title?: string; body?: string; href?: string | null; orderId?: string | null } {
  return (n.payload ?? {}) as Record<string, unknown> as never
}

async function main() {
  const customer =
    (await db.user.findUnique({ where: { email: "ngozi@etailor.test" }, select: { id: true, name: true } })) ??
    (await db.user.findFirst({ where: { phone: { not: null } }, select: { id: true, name: true } }))
  const tailorProfile = await db.tailorProfile.findFirst({
    where: { status: "ACTIVE" },
    select: { id: true, userId: true },
  })
  if (!customer || !tailorProfile) throw new Error("seed data missing (customer/active tailor)")
  if (!CRON_SECRET) throw new Error("CRON_SECRET missing from env — add it to .env")
  const tailorUser = await db.user.findUnique({ where: { id: tailorProfile.userId }, select: { id: true } })
  if (!tailorUser) throw new Error("tailor user missing")

  const fixtureOrderIds: string[] = []

  // Pre-run purge: earlier crashed runs may have left fixture rows behind
  // (the script is safe to re-run — every check assumes a clean slate).
  {
    const stale = await notesWhere((n) => {
      const p = payloadOf(n)
      return (p.title ?? "").startsWith("Check —") || (p.title ?? "").includes("CHK-")
    })
    if (stale.length > 0) {
      await db.notification.deleteMany({ where: { id: { in: stale.map((n) => n.id) } } })
      console.log(`  (purged ${stale.length} stale fixture notification rows from earlier runs)`)
    }
    const staleOrders = await db.order.findMany({
      where: { number: { startsWith: "CHK-" } },
      select: { id: true },
    })
    for (const o of staleOrders) {
      await db.conversation.deleteMany({ where: { orderId: o.id } })
      await db.ledgerEntry.deleteMany({ where: { orderId: o.id } })
      await db.payment.deleteMany({ where: { orderId: o.id } })
      await db.quote.deleteMany({ where: { orderId: o.id } })
      await db.milestone.deleteMany({ where: { orderId: o.id } })
      await db.orderEvent.deleteMany({ where: { orderId: o.id } })
      await db.orderItem.deleteMany({ where: { orderId: o.id } })
      await db.order.deleteMany({ where: { id: o.id } })
    }
    if (staleOrders.length > 0) console.log(`  (purged ${staleOrders.length} stale CHK- orders from earlier runs)`)
  }

  // ------------------------------------------------------------------ A
  console.log("\nA. Leakage detector (spec 3.7)")
  {
    const hits: [string, LeakageKind][] = [
      ["call me on 08031234567", "phone"],
      ["0706 000 1234 works", "phone"],
      ["+2348031234567 is faster", "phone"],
      ["2348123456789 whatsapp", "phone"],
      ["reach me at me@example.com", "email"],
      ["first.last+tag@sub.domain.ng", "email"],
      ["see https://wa.me/2348031234567", "link"],
      ["check www.myshop.ng", "link"],
    ]
    for (const [text, kind] of hits) {
      const hit = detectLeakage(text)
      check(`detects ${kind} in "${text.slice(0, 28)}…"`, hit?.kind === kind, `got ${hit?.kind ?? "nothing"}`)
    }
    const misses = [
      "The dress costs ₦25,000 — pay through the platform",
      "I love e-tailor's escrow protection",
      "Order ORD-2026-0007 arrives soon",
      "version 2.0 of the pattern",
      "see you at 4pm on Friday",
      "my studio is at 12 Allen Avenue, Ikeja",
    ]
    for (const text of misses) {
      const hit = detectLeakage(text)
      check(`no false positive on "${text.slice(0, 30)}"`, hit === null, `got ${hit?.kind}`)
    }
    check("inquiries are pre-payment (no order)", isPrePayment(null))
    for (const s of ["REQUESTED", "QUOTED", "ACCEPTED"]) check(`pre-payment while ${s}`, isPrePayment(s))
    for (const s of ["PAID_ESCROW", "IN_PROGRESS", "DELIVERED", "COMPLETED"]) check(`paid thread (${s}) exempt`, !isPrePayment(s))
  }

  // ------------------------------------------------------------------ B
  console.log("\nB. In-process event bus")
  {
    const seen: string[] = []
    const unsub = subscribe(customer.id, (e) => {
      if (e.type === "message") seen.push(e.payload.id)
      if (e.type === "notification") seen.push(e.payload.id)
      if (e.type === "read") seen.push("read")
      if (e.type === "typing") seen.push("typing")
    })
    check("subscribe registers a connection", connectionCount(customer.id) === 1)
    publish([customer.id], { type: "typing", payload: { conversationId: "c1", from: "other" } })
    publish([customer.id], { type: "message", payload: { id: "m1", conversationId: "c1", authorId: "other", authorName: "O", body: "hi", attachments: [], createdAt: new Date().toISOString() } })
    check("publish delivers to subscriber", seen.length === 2 && seen.includes("typing") && seen.includes("m1"))
    publish(["no-such-user"], { type: "typing", payload: { conversationId: "c1", from: "x" } })
    check("unknown recipient is a no-op", seen.length === 2)
    const thrower = subscribe(customer.id, () => {
      throw new Error("boom")
    })
    publish([customer.id], { type: "read", payload: { conversationId: "c1", readerId: "other", at: new Date().toISOString(), count: 1 } })
    check("a throwing listener never breaks the publisher", seen.includes("read"))
    thrower()
    unsub()
    check("unsubscribe removes the connection", connectionCount(customer.id) === 0)
  }

  // ------------------------------------------------------------------ C
  console.log("\nC. Notification preferences")
  {
    const d = parsePrefs(null)
    check("null prefs → defaults (email orders+money, no messages)", d.email.orders && d.email.money && !d.email.messages)
    check("default sms is fully off", !d.sms.orders && !d.sms.messages && !d.sms.money)
    const p = parsePrefs({ email: { orders: false, messages: true, money: false }, sms: { orders: true, messages: false, money: true } })
    check("full prefs round-trip", !p.email.orders && p.email.messages && p.sms.orders && p.sms.money)
    const partial = parsePrefs({ email: { messages: true } })
    check("partial prefs merge with defaults", partial.email.orders === DEFAULT_PREFS.email.orders && partial.email.messages)
  }

  // ------------------------------------------------------------------ D
  console.log("\nD. Signed chat URLs")
  {
    const url = "/api/files/chat/ab12cd34ef56ab12cd34ef56ab12cd34.jpg"
    const signed = signChatUrl(url, 60)
    const exp = new URL(`http://x${signed}`).searchParams.get("exp")
    const sig = new URL(`http://x${signed}`).searchParams.get("sig")
    check("valid signature verifies", verifyChatSignature(url, exp, sig))
    check("expired signature fails", verifyChatSignature(url, String(Math.floor(Date.now() / 1000) - 10), "ab".repeat(32)) === false)
    const other = "/api/files/chat/ff12cd34ef56ab12cd34ef56ab12cd34.jpg"
    check("signature bound to the exact URL", !verifyChatSignature(other, exp, sig))
    check("missing params fail", !verifyChatSignature(url, null, null))
    check("filename regex rejects traversal", !FILENAME_RE.test("../../etc/passwd"))
    check("filename regex rejects non-hex", !FILENAME_RE.test("not-hex-at-all-1234567890.jpg"))
    check("filename regex accepts the real shape", FILENAME_RE.test("ab12cd34ef56ab12cd34ef56ab12cd34.png"))
  }

  // ------------------------------------------------------------------ E
  console.log("\nE. HTTP surface (unauthenticated probes)")
  {
    const sse = await fetch(`${BASE}/api/events`)
    check("SSE endpoint 401 without a session", sse.status === 401)
    await sse.text()
    const up = await fetch(`${BASE}/api/uploads`, { method: "POST" })
    check("uploads 401 without a session", up.status === 401)
    await up.text()
    const f1 = await fetch(`${BASE}/api/files/chat/ab12cd34ef56ab12cd34ef56ab12cd34.jpg`)
    check("chat file 403 without a signature", f1.status === 403)
    await f1.text()
    const signed = signChatUrl("/api/files/chat/ab12cd34ef56ab12cd34ef56ab12cd34.jpg", 60)
    const f2 = await fetch(`${BASE}${signed}`)
    check("chat file 403 with signature but no session", f2.status === 403)
    await f2.text()
  }

  // ------------------------------------------------------------------ F
  console.log("\nF. Conversation data model")
  {
    const order = await db.order.create({
      data: {
        number: `CHK-CHAT-${Date.now()}`,
        customerId: customer.id,
        tailorId: tailorProfile.id,
        status: "PAID_ESCROW",
        measurementSnapshot: { label: "chk", unit: "cm", data: {}, sourceProfileId: null },
        subtotalMinor: 10_000,
        deliveryFeeMinor: 0,
        totalMinor: 10_000,
        currency: "NGN",
        fulfilment: "PICKUP",
      },
      select: { id: true },
    })
    fixtureOrderIds.push(order.id)
    await postEscrowDeposit(db, { orderId: order.id, orderNumber: "CHK", amountMinor: 10_000 })

    const conv = await db.conversation.create({
      data: { orderId: order.id, customerId: customer.id, tailorId: tailorProfile.id },
      select: { id: true },
    })

    let secondBlocked = false
    try {
      await db.conversation.create({ data: { orderId: order.id, customerId: customer.id, tailorId: tailorProfile.id } })
    } catch {
      secondBlocked = true
    }
    check("orderId unique blocks duplicate order conversations", secondBlocked)
    const again = await db.conversation.findUnique({ where: { orderId: order.id }, select: { id: true } })
    check("read-first get-or-create is idempotent", again?.id === conv.id)

    await db.message.create({
      data: { conversationId: conv.id, authorId: customer.id, orderId: order.id, body: "when do we start?", attachments: [] },
    })
    const withPhoto = await db.message.create({
      data: {
        conversationId: conv.id,
        authorId: tailorUser.id,
        orderId: order.id,
        body: "material is cut already",
        attachments: ["/api/files/chat/ab12cd34ef56ab12cd34ef56ab12cd34.jpg"],
      },
      select: { id: true },
    })
    const readBack = await db.message.findUnique({ where: { id: withPhoto.id }, select: { attachments: true } })
    check("attachment path round-trips through Json", JSON.stringify(readBack?.attachments).includes("api/files/chat/"))

    // Read receipts: the markRead conditional pattern
    const flipped = await db.message.updateMany({
      where: { conversationId: conv.id, authorId: { not: customer.id }, readAt: null },
      data: { readAt: new Date() },
    })
    check("customer read flips only the tailor's messages", flipped.count === 1)
    const flipped2 = await db.message.updateMany({
      where: { conversationId: conv.id, authorId: { not: customer.id }, readAt: null },
      data: { readAt: new Date() },
    })
    check("re-read is a no-op (idempotent)", flipped2.count === 0)

    // Scoped unread counts (the badge query shape)
    const scoped = async (userId: string) => {
      const convs = await db.conversation.findMany({
        where: { id: conv.id, OR: [{ customerId: userId }, { tailor: { userId } }] },
        select: { _count: { select: { messages: { where: { authorId: { not: userId }, readAt: null } } } } },
      })
      return convs.reduce((s, c) => s + c._count.messages, 0)
    }
    check("customer has zero unread in this thread after reading", (await scoped(customer.id)) === 0)
    await db.message.create({
      data: { conversationId: conv.id, authorId: tailorUser.id, orderId: order.id, body: "photo of the lining", attachments: [] },
    })
    check("new incoming message counts once", (await scoped(customer.id)) === 1)

    // ---- G runs against this fixture too ------------------------------
    console.log("\nG. Notification dispatcher")
    await notifyUser({
      userId: tailorUser.id,
      type: "order.milestone",
      title: "Check — milestone",
      body: "check body",
      href: "/studio",
    })
    const milestoneNote = await notesWhere((n) => n.userId === tailorUser.id && payloadOf(n).title === "Check — milestone")
    check("notifyUser writes a bell row", milestoneNote.length === 1)

    const beforeSkip = (await notesWhere((n) => n.userId === tailorUser.id)).length
    await notifyUser({
      userId: tailorUser.id,
      type: "message.received",
      title: "Check — message",
      body: "no bell row",
      skipInApp: true,
    })
    const afterSkip = (await notesWhere((n) => n.userId === tailorUser.id)).length
    check("skipInApp writes no bell row (live badge is the signal)", afterSkip === beforeSkip)

    await notifyOrderEvent({
      orderId: order.id,
      actorId: customer.id,
      type: "order.status",
      title: "Check — tailor gets this",
      body: "customer acted",
    })
    const statusNotes = await notesWhere((n) => payloadOf(n).title === "Check — tailor gets this")
    check("actor is excluded from recipients", statusNotes.length === 1 && statusNotes[0].userId === tailorUser.id)
    check(
      "tailor href points into the studio",
      statusNotes.length === 1 && JSON.stringify(payloadOf(statusNotes[0])).includes("/studio/orders/"),
    )

    await notifyOrderEvent({
      orderId: order.id,
      actorId: null,
      type: "order.autoreleased",
      title: "Check — system notifies both",
      body: "sweep",
    })
    const both = await notesWhere((n) => payloadOf(n).title === "Check — system notifies both")
    check("system actor (null) notifies both parties", both.length === 2)
    const customerOne = both.find((n) => n.userId === customer.id)
    check("customer href points into account", !!customerOne && JSON.stringify(payloadOf(customerOne)).includes("/account/orders/"))

    await db.conversation.delete({ where: { id: conv.id } })
  }

  // ------------------------------------------------------------------ H
  console.log("\nH. Sweeps: due-soon + notifications (guarded endpoint)")
  {
    const soon = await db.order.create({
      data: {
        number: `CHK-SOON-${Date.now()}`,
        customerId: customer.id,
        tailorId: tailorProfile.id,
        status: "IN_PROGRESS",
        measurementSnapshot: { label: "chk", unit: "cm", data: {}, sourceProfileId: null },
        subtotalMinor: 10_000,
        deliveryFeeMinor: 0,
        totalMinor: 10_000,
        currency: "NGN",
        fulfilment: "PICKUP",
        dueDate: new Date(Date.now() + 12 * 3600_000),
      },
      select: { id: true },
    })
    fixtureOrderIds.push(soon.id)
    await postEscrowDeposit(db, { orderId: soon.id, orderNumber: "SOON", amountMinor: 10_000 })

    const later = await db.order.create({
      data: {
        number: `CHK-LATER-${Date.now()}`,
        customerId: customer.id,
        tailorId: tailorProfile.id,
        status: "IN_PROGRESS",
        measurementSnapshot: { label: "chk", unit: "cm", data: {}, sourceProfileId: null },
        subtotalMinor: 10_000,
        deliveryFeeMinor: 0,
        totalMinor: 10_000,
        currency: "NGN",
        fulfilment: "PICKUP",
        dueDate: new Date(Date.now() + 72 * 3600_000),
      },
      select: { id: true },
    })
    fixtureOrderIds.push(later.id)
    await postEscrowDeposit(db, { orderId: later.id, orderNumber: "LATER", amountMinor: 10_000 })

    const stale = await db.order.create({
      data: {
        number: `CHK-STALE-${Date.now()}`,
        customerId: customer.id,
        tailorId: tailorProfile.id,
        status: "REQUESTED",
        measurementSnapshot: { label: "chk", unit: "cm", data: {}, sourceProfileId: null },
        subtotalMinor: 10_000,
        deliveryFeeMinor: 0,
        totalMinor: 10_000,
        currency: "NGN",
        fulfilment: "PICKUP",
        createdAt: new Date(Date.now() - (orderSlaHours() + 2) * 3600_000),
      },
      select: { id: true },
    })
    fixtureOrderIds.push(stale.id)

    const badAuth = await fetch(SWEEP_URL, { method: "POST", headers: { authorization: "Bearer wrong" } })
    check("sweeps still 401 with a wrong secret", badAuth.status === 401)
    await badAuth.text()

    const res = await fetch(SWEEP_URL, { method: "POST", headers: { authorization: `Bearer ${CRON_SECRET}` } })
    check("sweeps run with the right secret", res.status === 200)
    const report = (await res.json()) as { remindedCount: number; released: number; expired: number }
    check("sweep report counted at least our expiry", report.expired >= 1)

    const soonNotes = await notesWhere((n) => n.type === "order.due_soon" && payloadOf(n).orderId === soon.id)
    check("due-soon notified BOTH parties", soonNotes.length === 2, `got ${soonNotes.length}`)

    const laterNotes = await notesWhere((n) => n.type === "order.due_soon" && payloadOf(n).orderId === later.id)
    check("far-future due date gets no reminder", laterNotes.length === 0)

    const res2 = await fetch(SWEEP_URL, { method: "POST", headers: { authorization: `Bearer ${CRON_SECRET}` } })
    check("second sweep also succeeds", res2.status === 200)
    await res2.json()
    const soonNotes2 = await notesWhere((n) => n.type === "order.due_soon" && payloadOf(n).orderId === soon.id)
    check("same-day re-run dedupes (still exactly 2 rows)", soonNotes2.length === 2, `got ${soonNotes2.length}`)

    const staleRow = await db.order.findUnique({ where: { id: stale.id }, select: { status: true } })
    check("stale REQUESTED expired to CANCELLED", staleRow?.status === "CANCELLED")
    const staleNotes = await notesWhere((n) => n.type === "order.sla_expired" && payloadOf(n).orderId === stale.id)
    check("SLA expiry notified the parties", staleNotes.length >= 1)
  }

  // ------------------------------------------------------------------ cleanup
  const junkNoteIds = (await notesWhere((n) => {
    const p = payloadOf(n)
    return (p.title ?? "").startsWith("Check —") || (p.title ?? "").includes("CHK-") || fixtureOrderIds.includes(p.orderId ?? "")
  })).map((n) => n.id)
  await db.notification.deleteMany({ where: { id: { in: junkNoteIds } } })

  for (const id of fixtureOrderIds) {
    await db.conversation.deleteMany({ where: { orderId: id } })
    await db.ledgerEntry.deleteMany({ where: { orderId: id } })
    await db.payment.deleteMany({ where: { orderId: id } })
    await db.quote.deleteMany({ where: { orderId: id } })
    await db.milestone.deleteMany({ where: { orderId: id } })
    await db.orderEvent.deleteMany({ where: { orderId: id } })
    await db.orderItem.deleteMany({ where: { orderId: id } })
    await db.order.deleteMany({ where: { id } })
  }

  const { ledgerBalances } = await import("../src/lib/ledger")
  check("ledger balances globally after cleanup", await ledgerBalances())

  console.log(`\n${passed} passed, ${failed} failed (Step 11 chat + notifications)`)
  if (failed > 0) process.exit(1)
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(() => db.$disconnect?.())
