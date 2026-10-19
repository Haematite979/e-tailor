/**
 * GET /api/health — liveness + readiness in one contract (Step 17, D-097).
 *
 * Three checks, each independently reported:
 *   db      — SELECT 1 through Prisma (engine + file reachable)
 *   ledger  — the global double-entry invariant: Σ debits === Σ credits
 *             (src/lib/ledger.ts ledgerBalances). If this ever fails the
 *             money story is broken and the platform should page someone,
 *             not serve traffic as if nothing happened.
 *   uploads — the upload root is writable (probe file round-trip); KYC +
 *             portfolio writes fail opaquely to users if it isn't.
 *
 * 200 + {"status":"ok"} when all pass; 503 + per-check detail otherwise.
 * External uptime monitors should alert on anything but 200.
 * no-store: a cached health answer is a lie.
 */
import { promises as fs } from "node:fs"
import path from "node:path"

import { NextResponse } from "next/server"

import { db } from "@/lib/db"
import { ledgerBalances } from "@/lib/ledger"
import { uploadRoot } from "@/lib/storage"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

interface CheckResult {
  ok: boolean
  ms: number
  detail?: string
}

async function checkDb(): Promise<CheckResult> {
  const t0 = Date.now()
  try {
    await db.$queryRawUnsafe("SELECT 1")
    return { ok: true, ms: Date.now() - t0 }
  } catch (err) {
    return { ok: false, ms: Date.now() - t0, detail: (err as Error).message }
  }
}

async function checkLedger(): Promise<CheckResult> {
  const t0 = Date.now()
  try {
    const balanced = await ledgerBalances()
    return {
      ok: balanced,
      ms: Date.now() - t0,
      detail: balanced ? "debits === credits" : "LEDGER UNBALANCED — investigate immediately",
    }
  } catch (err) {
    return { ok: false, ms: Date.now() - t0, detail: (err as Error).message }
  }
}

async function checkUploads(): Promise<CheckResult> {
  const t0 = Date.now()
  const dir = uploadRoot()
  try {
    const probe = path.join(dir, `.health-probe-${Date.now()}`)
    await fs.writeFile(probe, "ok")
    await fs.unlink(probe)
    return { ok: true, ms: Date.now() - t0, detail: dir }
  } catch (err) {
    return {
      ok: false,
      ms: Date.now() - t0,
      detail: `${dir}: ${(err as Error).message}`,
    }
  }
}

export async function GET() {
  const [dbCheck, ledgerCheck, uploadsCheck] = await Promise.all([
    checkDb(),
    checkLedger(),
    checkUploads(),
  ])

  const checks = { db: dbCheck, ledger: ledgerCheck, uploads: uploadsCheck }
  const ok = Object.values(checks).every((c) => c.ok)

  return NextResponse.json(
    {
      status: ok ? "ok" : "unhealthy",
      checks,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    },
    {
      status: ok ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  )
}
