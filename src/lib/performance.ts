/**
 * Tailor performance scoring (Step 12, spec 3.8).
 *
 * The four trust metrics — completion rate, on-time rate, response time,
 * dispute rate — plus the review aggregate are denormalised on
 * TailorProfile and recomputed from source rows by ONE function, inside
 * the caller's transaction when there is one:
 *
 *   ratingAvg / ratingCount   ← approved reviews
 *   completionRate            ← COMPLETED ÷ (COMPLETED+CANCELLED+REFUNDED)
 *   onTimeRate                ← DELIVERED events ≤ dueDate ÷ deliveries
 *                               with a due date
 *   responseMinutesAvg        ← MEDIAN minutes from order placement to the
 *                               tailor's first action on that order
 *   disputeRate               ← disputes ÷ paid orders (0 until Step 14)
 *
 * Recompute hooks live at every transition that can change a metric:
 * review submit/reply, tailor accept/counter-offer/decline, delivery,
 * completion (confirm + auto-release), refund, cancellation, SLA expiry.
 *
 * Design notes (D-057):
 * - MEDIAN response time, not mean: a single ignored request can't wreck
 *   a small tailor's number, and a burst of fast replies can't fake it.
 * - Response time measures the tailor's FIRST action of any kind on the
 *   order (quote, accept or decline — all are responses to the customer).
 *   Requests that expired unanswered never contribute a sample; they
 *   punish completion rate instead, which is the honest place for it.
 * - On-time is judged at DELIVERY (the moment the garment reached the
 *   customer), not at completion (which can lag on the customer).
 * - Disputes count per ORDER (not per dispute row — one row per order
 *   by schema) over orders that ever reached escrow.
 * - null vs 0: with no sample the metric is null ("no data yet"), never
 *   a scary 0 that reads as "0% on time".
 */
import { db } from "@/lib/db"
import type { Prisma, TailorProfile } from "@prisma/client"

export type PerfDb = Prisma.TransactionClient | typeof db

/** Escalation-ladder state stored on TailorProfile.perfState. */
export type PerfState = {
  ladder: "CLEAN" | "WARNED"
  /** ISO timestamp of the warning (the suspension clock starts here). */
  warnedAt?: string
  /** Which thresholds failed when the warning was raised. */
  violations?: string[]
  /** ISO timestamp of the last sweep that looked at this tailor. */
  lastSweepAt?: string
}

export function parsePerfState(raw: unknown): PerfState {
  if (!raw || typeof raw !== "object") return { ladder: "CLEAN" }
  const src = raw as Partial<PerfState>
  const ladder = src.ladder === "WARNED" ? "WARNED" : "CLEAN"
  return {
    ladder,
    warnedAt: typeof src.warnedAt === "string" ? src.warnedAt : undefined,
    violations: Array.isArray(src.violations)
      ? src.violations.filter((v): v is string => typeof v === "string")
      : undefined,
    lastSweepAt: typeof src.lastSweepAt === "string" ? src.lastSweepAt : undefined,
  }
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

function round2(x: number): number {
  return Math.round(x * 100) / 100
}

/**
 * Recompute every metric for one tailor and persist them. Accepts the
 * caller's transaction client so the numbers move atomically with the
 * transition that triggered them. Returns the written values.
 */
export async function recomputeTailorMetrics(
  tailorId: string,
  tx: PerfDb = db,
): Promise<{
  ratingAvg: number
  ratingCount: number
  completionRate: number | null
  onTimeRate: number | null
  responseMinutesAvg: number | null
  disputeRate: number | null
}> {
  const profile = await tx.tailorProfile.findUnique({
    where: { id: tailorId },
    select: { userId: true },
  })
  if (!profile) {
    throw new Error(`recomputeTailorMetrics: no tailor ${tailorId}`)
  }

  // --- reviews aggregate ---------------------------------------------------
  const [reviewAgg, ratingCount] = await Promise.all([
    tx.review.aggregate({
      where: { order: { tailorId }, approved: true },
      _avg: { rating: true },
    }),
    tx.review.count({ where: { order: { tailorId }, approved: true } }),
  ])
  const ratingAvg = ratingCount > 0 ? round2(reviewAgg._avg.rating ?? 0) : 0

  // --- terminal outcomes → completion rate ---------------------------------
  const [completed, cancelled, refunded] = await Promise.all([
    tx.order.count({ where: { tailorId, status: "COMPLETED" } }),
    tx.order.count({ where: { tailorId, status: "CANCELLED" } }),
    tx.order.count({ where: { tailorId, status: "REFUNDED" } }),
  ])
  const outcomes = completed + cancelled + refunded
  const completionRate = outcomes > 0 ? round2(completed / outcomes) : null

  // --- deliveries vs due date → on-time rate -------------------------------
  // Orders that reached delivery (DELIVERED or beyond) with a due date.
  const deliveries = await tx.order.findMany({
    where: {
      tailorId,
      status: { in: ["DELIVERED", "COMPLETED"] },
      dueDate: { not: null },
    },
    select: { id: true, dueDate: true },
    take: 1000,
  })
  let onTime = 0
  let judged = 0
  if (deliveries.length > 0) {
    const deliveredEvents = await tx.orderEvent.findMany({
      where: { orderId: { in: deliveries.map((o) => o.id) }, status: "DELIVERED" },
      select: { orderId: true, createdAt: true },
      orderBy: { createdAt: "asc" },
    })
    const firstDelivery = new Map<string, Date>()
    for (const ev of deliveredEvents) {
      if (!firstDelivery.has(ev.orderId)) firstDelivery.set(ev.orderId, ev.createdAt)
    }
    for (const o of deliveries) {
      const at = firstDelivery.get(o.id)
      // No DELIVERED event → the row never went through the state
      // machine; guessing on-time-ness would invent data. Excluded from
      // the denominator entirely.
      if (!at) continue
      judged++
      if (at.getTime() <= (o.dueDate as Date).getTime()) onTime++
    }
  }
  const onTimeRate = judged > 0 ? round2(onTime / judged) : null

  // --- first tailor action per order → median response minutes --------------
  const requests = await tx.order.findMany({
    where: { tailorId, status: { notIn: ["REQUESTED"] } },
    select: { id: true, createdAt: true },
    take: 1000,
  })
  let responseMinutesAvg: number | null = null
  if (requests.length > 0) {
    const firstActions = await tx.orderEvent.findMany({
      where: {
        orderId: { in: requests.map((o) => o.id) },
        actorId: profile.userId,
      },
      select: { orderId: true, createdAt: true },
      orderBy: { createdAt: "asc" },
      take: 5000,
    })
    const firstPerOrder = new Map<string, Date>()
    for (const ev of firstActions) {
      if (!firstPerOrder.has(ev.orderId)) firstPerOrder.set(ev.orderId, ev.createdAt)
    }
    const minutes = requests
      .filter((o) => firstPerOrder.has(o.id))
      .map((o) => {
        const acted = firstPerOrder.get(o.id) as Date
        return Math.max(0, Math.round((acted.getTime() - o.createdAt.getTime()) / 60_000))
      })
    responseMinutesAvg = median(minutes)
  }

  // --- disputes over paid orders → dispute rate -----------------------------
  const [disputes, paid] = await Promise.all([
    tx.dispute.count({ where: { order: { tailorId } } }),
    tx.order.count({
      where: {
        tailorId,
        payments: { some: { kind: "ESCROW_DEPOSIT", status: "SUCCESS" } },
      },
    }),
  ])
  const disputeRate = paid > 0 ? round2(disputes / paid) : null

  const written = {
    ratingAvg,
    ratingCount,
    completionRate,
    onTimeRate,
    responseMinutesAvg,
    disputeRate,
  }
  await tx.tailorProfile.update({
    where: { id: tailorId },
    data: {
      ratingAvg,
      ratingCount,
      completionRate,
      onTimeRate,
      responseMinutesAvg,
      disputeRate,
    },
  })
  return written
}

// ---------------------------------------------------------------------------
// Thresholds + the escalation ladder (sweep #3, spec 3.8 "poor performance
// triggers warnings, then suspension")
// ---------------------------------------------------------------------------

function numEnv(name: string, fallback: number): number {
  const v = Number(process.env[name])
  return Number.isFinite(v) && v > 0 ? v : fallback
}

export function perfThresholds() {
  return {
    /** Minimum terminal outcomes before any threshold is judged. */
    minSamples: Math.floor(numEnv("PERF_MIN_SAMPLES", 5)),
    /** Minimum reviews before the rating threshold is judged. */
    minReviews: Math.floor(numEnv("PERF_MIN_REVIEWS", 5)),
    /** Completion rate below this = violation (default 70%). */
    completion: numEnv("PERF_WARN_COMPLETION", 0.7),
    /** On-time rate below this = violation (default 60%). */
    onTime: numEnv("PERF_WARN_ONTIME", 0.6),
    /** Dispute rate above this = violation (default 15%). */
    dispute: numEnv("PERF_WARN_DISPUTE", 0.15),
    /** Rating below this (with minReviews) = violation (default 3.0). */
    rating: numEnv("PERF_WARN_RATING", 3.0),
    /** Days a tailor stays WARNED before suspension (default 7). */
    suspendAfterDays: numEnv("PERF_SUSPEND_AFTER_DAYS", 7),
  }
}

/**
 * Which thresholds does this profile violate right now? Empty = clean.
 * `samples` = terminal outcome count (completion denominator) — passed in
 * by the sweep so it only computes once per profile.
 */
export function perfViolations(
  tailor: Pick<
    TailorProfile,
    "completionRate" | "onTimeRate" | "disputeRate" | "ratingAvg" | "ratingCount"
  >,
  samples: number,
  t = perfThresholds(),
): string[] {
  const v: string[] = []
  if (samples >= t.minSamples) {
    if (tailor.completionRate != null && tailor.completionRate < t.completion) {
      v.push(`completion rate ${Math.round(tailor.completionRate * 100)}% < ${Math.round(t.completion * 100)}%`)
    }
    if (tailor.onTimeRate != null && tailor.onTimeRate < t.onTime) {
      v.push(`on-time rate ${Math.round(tailor.onTimeRate * 100)}% < ${Math.round(t.onTime * 100)}%`)
    }
    if (tailor.disputeRate != null && tailor.disputeRate > t.dispute) {
      v.push(`dispute rate ${Math.round(tailor.disputeRate * 100)}% > ${Math.round(t.dispute * 100)}%`)
    }
  }
  if (tailor.ratingCount >= t.minReviews && tailor.ratingAvg < t.rating) {
    v.push(`rating ${tailor.ratingAvg.toFixed(1)} < ${t.rating.toFixed(1)} over ${tailor.ratingCount} reviews`)
  }
  return v
}

/** Human sentence for notification bodies. */
export function violationsSentence(violations: string[]): string {
  return violations.join("; ")
}
