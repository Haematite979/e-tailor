/**
 * POST /api/cron/order-sweeps — the two time-based order rules
 * (Step 10, spec 3.5/5):
 *
 *  1. ESCROW AUTO-RELEASE: DELIVERED past `autoReleaseAt` with no dispute
 *     → COMPLETED + ledger release (default window: 72h after delivery)
 *  2. RESPONSE SLA: REQUESTED/QUOTED older than ORDER_SLA_HOURS
 *     (default 24h) → CANCELLED with an expiry event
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
import { NextResponse } from "next/server"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { completeOrderAndRelease, orderSlaHours } from "@/lib/order-flow"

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

async function runSweeps() {
  const now = new Date()
  const systemId = await systemActorId()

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
    select: { id: true, number: true, status: true },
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
        expired++
        await logAudit(systemId, "order.sla_expire", `order:${order.id}`, { number: order.number })
      }
    } catch (err) {
      console.error(`[sweeps] expire failed for ${order.number}`, err)
      expireFailures.push(order.number)
    }
  }

  return { released, expired, releaseFailures, expireFailures, scanned: releasable.length + stale.length }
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
