/**
 * Step 17 (D-097) — failure-path proof for /api/health.
 *
 *   bun scripts/health-negative-test.ts
 *
 * Breaks the ledger invariant by +1000 kobo on one entry, curls health
 * (expects 503 + ledger failed), restores the entry, curls again
 * (expects 200). The server under test must be running on :3000.
 * Guarded: refuses to run against a ledger that is ALREADY unbalanced,
 * and always restores in a finally block.
 */
import { db } from "../src/lib/db"

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3000"

async function health(): Promise<{ code: number; body: string }> {
  const res = await fetch(`${BASE}/api/health`)
  return { code: res.status, body: await res.text() }
}

async function main() {
  const before = await health()
  if (before.code !== 200) {
    console.error(`refusing: health is already ${before.code}: ${before.body}`)
    process.exit(1)
  }
  console.log("baseline health: 200 OK")

  const agg = await db.ledgerEntry.aggregate({ _sum: { debitMinor: true, creditMinor: true } })
  if ((agg._sum.debitMinor ?? 0) !== (agg._sum.creditMinor ?? 0)) {
    console.error("refusing: ledger is already unbalanced — fix before testing")
    process.exit(1)
  }

  const entry = await db.ledgerEntry.findFirstOrThrow({ select: { id: true, debitMinor: true } })

  let broken: Awaited<ReturnType<typeof health>>
  try {
    await db.ledgerEntry.update({
      where: { id: entry.id },
      data: { debitMinor: { increment: 1000 } },
    })
    broken = await health()
  } finally {
    await db.ledgerEntry.update({
      where: { id: entry.id },
      data: { debitMinor: entry.debitMinor },
    })
  }

  const after = await health()

  const passBroken = broken.code === 503 && broken.body.includes('"ledger"') && broken.body.includes("false")
  const passRestored = after.code === 200
  console.log(`unbalanced  → HTTP ${broken.code} (ledger ok=false in body: ${broken.body.includes('"ok":false')})`)
  console.log(`restored    → HTTP ${after.code}`)
  console.log(
    passBroken && passRestored
      ? "health-negative-test: PASS — 503 on broken money, 200 after restore"
      : "health-negative-test: FAIL",
  )
  process.exit(passBroken && passRestored ? 0 : 1)
}

main().catch((e) => {
  console.error("health-negative-test crashed:", e)
  process.exit(1)
})
