/**
 * POST /api/cron/order-sweeps — the three time-based order rules
 * (Step 10, spec 3.5/5; due-date reminders + notifications in Step 11):
 *
 *  1. ESCROW AUTO-RELEASE: DELIVERED past `autoReleaseAt` with no dispute
 *     → COMPLETED + ledger release (default window: 72h after delivery)
 *  2. RESPONSE SLA: REQUESTED/QUOTED older than ORDER_SLA_HOURS
 *     (default 24h) → CANCELLED with an expiry event
 *  3. DUE-SOON REMINDER (Step 11, spec 3.11): paid + in-work orders due
 *     within 24h → notify both parties (deduped per order per day via a
 *     scan of yesterday's `order.due_soon` notification rows)
 *  4. PERFORMANCE LADDER (Step 12, spec 3.8): ACTIVE tailors whose
 *     metrics breach thresholds get ONE warning; still breaching after
 *     PERF_SUSPEND_AFTER_DAYS (default 7) → SUSPENDED from search.
 *     Recovered metrics clear the warning. Un-suspension is an admin
 *     action (Step 15 console).
 *  5. REQUEST-BOARD EXPIRY (D-112): OPEN custom requests past
 *     `expiresAt` → EXPIRED; the customer and every PENDING bidder are
 *     notified. Nothing was ever charged — the board holds no money.
 *
 * Auth: `Authorization: Bearer <CRON_SECRET>`, compared timing-safe.
 * With no CRON_SECRET configured the route refuses everything (a cron
 * secret is mandatory before this is scheduled anywhere — Step 17).
 * Each order is processed in its own transaction so one failure never
 * rolls back the whole sweep; outcomes are reported in the response.
 *
 * Audit rows need a real actor (AuditLog.actorId is a FK to User), so the
 * sweep runs under a dedicated system service account, created on first
 * use — never a fake id that would silently fail the FK.
 */
import { timingSafeEqual } from "node:crypto"
import { revalidatePath } from "next/cache"
import { NextResponse } from "next/server"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { completeOrderAndRelease, orderSlaHours } from "@/lib/order-flow"
import { notifyOrderEvent, notifyUser, orderHrefFor } from "@/lib/notify"
import { parsePerfState, perfThresholds, perfViolations, recomputeTailorMetrics, violationsSentence } from "@/lib/performance"
import type { OrderStatus } from "@prisma/client"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const SYSTEM_EMAIL = "system@etailor.internal"

async function systemActorId(): Promise<string> {
  const existing = await db.user.findUnique({
    where: { email: SYSTEM_EMAIL },
    select: { id: true },
  })
  if (existing) return existing.id
  const created = await db.user.create({
    data: { name: "System (scheduler)", email: SYSTEM_EMAIL, roles: [] },
  })
  return created.id
}

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const header = request.headers.get("authorization") ?? ""
  const expected = `Bearer ${secret}`
  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(header, "utf8")
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

/** Orders whose due date lands within the next 24h (spec 3.11). */
const IN_WORK: OrderStatus[] = ["PAID_ESCROW", "IN_PROGRESS", "ADJUSTMENTS", "READY_FOR_FITTING"]

async function runSweeps() {
  const now = new Date()
  const systemId = await systemActorId()

  // --- 0. Due-soon reminders (Step 11) ------------------------------------
  // Dedupe: skip (order, user) pairs already reminded in the last 20h.
  const recentReminders = await db.notification.findMany({
    where: { type: "order.due_soon", createdAt: { gte: new Date(now.getTime() - 20 * 3600_000) } },
    select: { userId: true, payload: true },
    take: 2000,
  })
  const reminded = new Set(
    recentReminders.map((r) => {
      const p = (r.payload ?? {}) as { orderId?: string }
      return `${r.userId}:${p.orderId ?? ""}`
    }),
  )
  const dueSoon = await db.order.findMany({
    where: {
      status: { in: IN_WORK },
      dueDate: { gte: now, lte: new Date(now.getTime() + 24 * 3600_000) },
    },
    select: {
      id: true,
      number: true,
      dueDate: true,
      customerId: true,
      tailor: { select: { userId: true } },
    },
    take: 200,
  })
  let remindedCount = 0
  for (const order of dueSoon) {
    // The where-clause range guarantees dueDate is set on these rows.
    const due = order.dueDate as Date
    for (const userId of [order.customerId, order.tailor.userId]) {
      if (reminded.has(`${userId}:${order.id}`)) continue
      await notifyUser({
        userId,
        type: "order.due_soon",
        title: `Due soon — ${order.number}`,
        body: `This order is due ${due.toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" })}.`,
        href: orderHrefFor(userId, order.customerId, order.id),
        orderId: order.id,
      })
      // also record for THIS run's dedupe window
      reminded.add(`${userId}:${order.id}`)
      remindedCount++
    }
  }

  // --- 1. Escrow auto-release -------------------------------------------
  const releasable = await db.order.findMany({
    where: { status: "DELIVERED", autoReleaseAt: { lte: now } },
    select: { id: true, number: true },
    take: 200,
  })
  let released = 0
  const releaseFailures: string[] = []
  for (const order of releasable) {
    try {
      const outcome = await db.$transaction((tx) =>
        completeOrderAndRelease(tx, {
          orderId: order.id,
          actorId: null,
          note: "Auto-released — the dispute window after delivery passed with no report",
        }),
      )
      if (outcome === "released") {
        released++
        await logAudit(systemId, "order.autorelease", `order:${order.id}`, { number: order.number })
        await notifyOrderEvent({
          orderId: order.id,
          actorId: null, // system → both parties
          type: "order.autoreleased",
          title: `Escrow released — ${order.number}`,
          body: "The post-delivery window passed with no report. The platform fee was deducted and the tailor's balance was credited.",
        })
      }
    } catch (err) {
      console.error(`[sweeps] release failed for ${order.number}`, err)
      releaseFailures.push(order.number)
    }
  }

  // --- 2. Response SLA expiry --------------------------------------------
  const cutoff = new Date(now.getTime() - orderSlaHours() * 3600_000)
  const stale = await db.order.findMany({
    where: {
      status: { in: ["REQUESTED", "QUOTED"] },
      createdAt: { lte: cutoff },
    },
    select: { id: true, number: true, status: true, tailorId: true },
    take: 200,
  })
  let expired = 0
  const expireFailures: string[] = []
  for (const order of stale) {
    try {
      const flipped = await db.order.updateMany({
        where: { id: order.id, status: order.status },
        data: { status: "CANCELLED" },
      })
      if (flipped.count > 0) {
        await db.orderEvent.create({
          data: {
            orderId: order.id,
            status: "CANCELLED",
            actorId: null,
            note: `Expired — no tailor response within the ${orderSlaHours()}h window. Nothing was charged.`,
          },
        })
        // Expiry is a terminal non-completion for the tailor (Step 12).
        await recomputeTailorMetrics(order.tailorId)
        expired++
        await logAudit(systemId, "order.sla_expire", `order:${order.id}`, { number: order.number })
        await notifyOrderEvent({
          orderId: order.id,
          actorId: null, // system → both parties (customer cares; tailor is informed)
          type: "order.sla_expired",
          title: `Request expired — ${order.number}`,
          body: `No tailor response within the ${orderSlaHours()}h window. Nothing was charged.`,
        })
      }
    } catch (err) {
      console.error(`[sweeps] expire failed for ${order.number}`, err)
      expireFailures.push(order.number)
    }
  }

  // --- 4. Performance ladder (Step 12, spec 3.8) --------------------------
  // Metrics are kept fresh by the transition hooks; the ladder only reads
  // them and escalates: CLEAN → WARNED → SUSPENDED. Recovery clears.
  const t = perfThresholds()
  const activeTailors = await db.tailorProfile.findMany({
    where: { status: "ACTIVE" },
    select: {
      id: true,
      userId: true,
      businessName: true,
      slug: true,
      completionRate: true,
      onTimeRate: true,
      disputeRate: true,
      ratingAvg: true,
      ratingCount: true,
      perfState: true,
      _count: {
        select: {
          orders: { where: { status: { in: ["COMPLETED", "CANCELLED", "REFUNDED"] } } },
        },
      },
    },
    take: 500,
  })
  let perfWarned = 0
  let perfSuspended = 0
  let perfCleared = 0
  for (const tp of activeTailors) {
    try {
      const samples = tp._count.orders
      const violations = perfViolations(tp, samples, t)
      const state = parsePerfState(tp.perfState)
      const nowIso = now.toISOString()

      if (violations.length === 0) {
        if (state.ladder === "WARNED") {
          await db.tailorProfile.update({
            where: { id: tp.id },
            data: { perfState: { ladder: "CLEAN", lastSweepAt: nowIso } },
          })
          await logAudit(systemId, "performance.warning_cleared", `tailor:${tp.id}`, { samples })
          await notifyUser({
            userId: tp.userId,
            type: "performance.warning",
            title: "Performance back on track",
            body: "Your numbers have recovered past the platform thresholds — the warning on your studio is cleared. Keep it up.",
            href: "/studio/reviews",
          })
          perfCleared++
        }
        continue
      }

      if (state.ladder === "CLEAN") {
        await db.tailorProfile.update({
          where: { id: tp.id },
          data: {
            perfState: { ladder: "WARNED", warnedAt: nowIso, violations, lastSweepAt: nowIso },
          },
        })
        await logAudit(systemId, "performance.warning", `tailor:${tp.id}`, {
          samples,
          violations,
        })
        await notifyUser({
          userId: tp.userId,
          type: "performance.warning",
          title: "Performance warning — action needed",
          body: `${violationsSentence(violations)}. Improve these within ${t.suspendAfterDays} days or the studio is suspended from search. Details and your live numbers are in Studio → Reviews.`,
          href: "/studio/reviews",
        })
        perfWarned++
        continue
      }

      // WARNED and still violating — suspend once the window elapses.
      const warnedAt = state.warnedAt ? new Date(state.warnedAt) : null
      if (
        warnedAt &&
        now.getTime() - warnedAt.getTime() >= t.suspendAfterDays * 24 * 3600_000
      ) {
        const flipped = await db.tailorProfile.updateMany({
          where: { id: tp.id, status: "ACTIVE" },
          data: {
            status: "SUSPENDED",
            perfState: { ladder: "WARNED", warnedAt: state.warnedAt, violations, lastSweepAt: nowIso },
          },
        })
        if (flipped.count > 0) {
          await logAudit(systemId, "performance.suspend", `tailor:${tp.id}`, {
            samples,
            violations,
            warnedAt: state.warnedAt,
          })
          await notifyUser({
            userId: tp.userId,
            type: "performance.suspended",
            title: `Studio suspended — ${tp.businessName}`,
            body: "Your metrics stayed below the platform thresholds past the warning window, so the studio is suspended from search and new orders. Contact the platform admin about reinstatement.",
            href: "/studio/reviews",
          })
          perfSuspended++
          // Evict the ISR-cached public storefront (it 404s while suspended).
          revalidatePath(`/tailors/${tp.slug}`)
        }
      }
    } catch (err) {
      console.error(`[sweeps] performance ladder failed for ${tp.slug}`, err)
    }
  }

  // --- 5. Request-board expiry (D-112) ------------------------------------
  // OPEN briefs past their board window close themselves; nobody was ever
  // charged. Customer + waiting bidders are told once (the flip is
  // conditional, so a request processed in a previous run matches zero
  // rows here).
  const staleRequests = await db.customRequest.findMany({
    where: { status: "OPEN", expiresAt: { lte: now } },
    select: {
      id: true,
      title: true,
      customerId: true,
      bids: { where: { status: "PENDING" }, select: { tailor: { select: { userId: true } } } },
    },
    take: 200,
  })
  let requestsExpired = 0
  for (const request of staleRequests) {
    try {
      const flipped = await db.customRequest.updateMany({
        where: { id: request.id, status: "OPEN" },
        data: { status: "EXPIRED" },
      })
      if (flipped.count === 0) continue
      // Terminal bids, so no tailor's "My bids" shows a waiting offer on a
      // lapsed brief.
      await db.bid.updateMany({
        where: { requestId: request.id, status: "PENDING" },
        data: { status: "DECLINED" },
      })
      requestsExpired++
      await logAudit(systemId, "request.expire", `request:${request.id}`, { title: request.title })
      await notifyUser({
        userId: request.customerId,
        type: "request.expired",
        title: `Your brief expired: ${request.title}`,
        body: "The board window closed with no awarded bid — nothing was charged. Post it again with tweaks, or message a tailor directly.",
        href: "/requests/new",
      })
      for (const bid of request.bids) {
        await notifyUser({
          userId: bid.tailor.userId,
          type: "request.expired",
          title: `Brief expired: ${request.title}`,
          body: "The customer's board window lapsed without an award. Fresh briefs land on the board as customers post them.",
          href: "/studio/requests",
        })
      }
    } catch (err) {
      console.error(`[sweeps] request expiry failed for ${request.id}`, err)
    }
  }

  return {
    remindedCount,
    released,
    expired,
    releaseFailures,
    expireFailures,
    perfWarned,
    perfSuspended,
    perfCleared,
    requestsExpired,
    scanned: dueSoon.length + releasable.length + stale.length + activeTailors.length + staleRequests.length,
  }
}

export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }
  const result = await runSweeps()
  return NextResponse.json({ ok: true, ...result })
}

// Some cron services GET. Same guard, same work.
export async function GET(request: Request) {
  return POST(request)
}
