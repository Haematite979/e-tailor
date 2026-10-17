/**
 * POST /api/cron/payout-sweep — the time-based payout rules (Step 13,
 * spec 3.6/5): weekly auto-payouts, failed-transfer retries with backoff,
 * and crash recovery for stuck reservations.
 *
 * Guarded exactly like the order sweeps (D-049): Bearer CRON_SECRET,
 * timing-safe. Kept on its own route so the payout cadence can differ
 * from the order sweep cadence in production cron.
 *
 * Three sweeps, each isolated per tailor/payout — one failure never
 * rolls back the others; outcomes are reported in the response:
 *
 *   A. weekly  — ACTIVE tailors with a bank, no in-flight payout,
 *                available ≥ minimum, last payout older than
 *                PAYOUT_WEEKLY_DAYS (default 6): pay the full balance
 *   B. retry   — FAILED payouts with attempts left, past the backoff
 *                window (2^attempts hours, ≤ 24h): re-arm and re-drive
 *   C. stuck   — PENDING payouts older than PAYOUT_STUCK_MINUTES: the
 *                process died between reserving and the provider call —
 *                re-drive with the same reference
 *
 * Runs under the system service account (D-049): AuditLog.actorId is a
 * real FK, so background machinery acts as the system user.
 */
import { timingSafeEqual } from "node:crypto"
import { NextResponse } from "next/server"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getSystemActorId } from "@/lib/system-actor"
import { tailorAvailableMinor } from "@/lib/ledger"
import {
  createPayout,
  drivePayout,
  rearmPayout,
} from "@/lib/payout-flow"
import { payoutKnobs, payoutRetryBackoffMs } from "@/lib/payouts"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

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
  const knobs = payoutKnobs()
  const systemId = await getSystemActorId()
  const report = {
    auto: { considered: 0, created: 0, processing: 0, failed: 0, skipped: [] as string[] },
    retry: { candidates: 0, reattempted: 0, failed: 0 },
    stuck: { found: 0, driven: 0, failed: 0 },
  }

  // --- Sweep A: weekly auto-payout --------------------------------------
  if (knobs.auto) {
    const tailors = await db.tailorProfile.findMany({
      where: { status: "ACTIVE" },
      select: {
        id: true,
        slug: true,
        bank: { select: { providerRecipientCode: true } },
        payouts: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { createdAt: true },
        },
      },
    })

    const cutoff = Date.now() - knobs.weeklyDays * 24 * 3_600_000
    for (const t of tailors) {
      report.auto.considered++
      try {
        if (!t.bank?.providerRecipientCode) {
          report.auto.skipped.push(`${t.slug}: no bank`)
          continue
        }
        const lastPayout = t.payouts[0]
        if (lastPayout && lastPayout.createdAt.getTime() > cutoff) {
          report.auto.skipped.push(`${t.slug}: paid recently`)
          continue
        }

        const available = await tailorAvailableMinor(db, t.id)
        if (available < knobs.minMinor) {
          report.auto.skipped.push(`${t.slug}: below minimum`)
          continue
        }

        const created = await createPayout({
          tailorId: t.id,
          amountMinor: available,
          currency: "NGN",
          reason: "Weekly auto-payout",
          actorId: systemId,
        })
        if (!created.ok) {
          report.auto.skipped.push(`${t.slug}: ${created.error}`)
          continue
        }
        report.auto.created++

        const driven = await drivePayout(created.payoutId, systemId)
        if (driven === "processing") report.auto.processing++
        else if (driven === "failed") report.auto.failed++
      } catch (err) {
        console.error(`[payout-sweep] auto failed for ${t.slug}`, err)
        report.auto.skipped.push(`${t.slug}: error`)
      }
    }
  }

  // --- Sweep B: retry failed payouts (backoff) ---------------------------
  const retryable = await db.payout.findMany({
    where: {
      status: "FAILED",
      attempts: { lt: knobs.retryMax },
      updatedAt: { lt: new Date(Date.now() - payoutRetryBackoffMs(1)) },
    },
    select: { id: true, providerRef: true, attempts: true, updatedAt: true },
  })
  for (const p of retryable) {
    // Per-row backoff: 2^attempts hours since the last attempt.
    if (p.updatedAt.getTime() > Date.now() - payoutRetryBackoffMs(p.attempts)) continue
    report.retry.candidates++
    try {
      const rearmed = await db.$transaction(async (tx) => rearmPayout(tx, p.id))
      if (!rearmed.ok) continue
      report.retry.reattempted++
      const driven = await drivePayout(p.id, systemId)
      if (driven === "failed") report.retry.failed++
      await logAudit(systemId, "payout.retried", `payout:${p.id}`, {
        reference: p.providerRef,
        attempt: p.attempts + 1,
        outcome: driven,
      })
    } catch (err) {
      console.error(`[payout-sweep] retry failed for ${p.providerRef}`, err)
    }
  }

  // --- Sweep C: crash-stuck reservations ---------------------------------
  const stuck = await db.payout.findMany({
    where: {
      status: "PENDING",
      updatedAt: { lt: new Date(Date.now() - knobs.stuckMinutes * 60_000) },
    },
    select: { id: true, providerRef: true },
  })
  for (const p of stuck) {
    report.stuck.found++
    try {
      const driven = await drivePayout(p.id, systemId)
      if (driven === "processing") report.stuck.driven++
      else if (driven === "failed") report.stuck.failed++
      await logAudit(systemId, "payout.stuck_recovered", `payout:${p.id}`, {
        reference: p.providerRef,
        outcome: driven,
      })
    } catch (err) {
      console.error(`[payout-sweep] stuck recovery failed for ${p.providerRef}`, err)
    }
  }

  // Rows that match zero-row conditional flips were already moved by a
  // concurrent run — the report simply shows nothing driven, which is fine.

  return report
}

export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }
  try {
    const report = await runSweeps()
    return NextResponse.json({ ok: true, ...report })
  } catch (err) {
    console.error("[payout-sweep] fatal", err)
    return NextResponse.json({ error: "sweep failed" }, { status: 500 })
  }
}

export async function GET(request: Request) {
  return POST(request)
}
