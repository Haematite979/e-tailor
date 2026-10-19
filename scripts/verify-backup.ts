/**
 * D-099 — verify a backup artifact: the machine-readable half of the
 * restore drill (deploy/restore.sh runs this, then boots the restored
 * DB and hits /api/health).
 *
 *   bun scripts/verify-backup.ts <backup.db>
 *
 * Checks (read-only, on a COPY-safe basis — this opens the file itself):
 *   1. PRAGMA integrity_check  → "ok"
 *   2. PRAGMA foreign_key_check → no violations
 *   3. row counters (users / orders / ledger entries / payouts)
 *   4. the ledger-balance invariant (Σ debits === Σ credits)
 *   5. journal_mode report (informational — the app flips WAL on boot)
 *
 * Exit 0 = all hard checks pass; exit 1 = the backup is not trustworthy.
 */
import { PrismaClient } from "@prisma/client"
import path from "node:path"

const file = path.resolve(process.argv[2] ?? "")
if (!file || !file.endsWith(".db")) {
  console.error("usage: bun scripts/verify-backup.ts <backup.db>")
  process.exit(1)
}

const db = new PrismaClient({
  datasourceUrl: `file:${file}?connection_limit=1`,
})

let failures = 0
function check(name: string, ok: boolean, detail = "") {
  const mark = ok ? "PASS" : "FAIL"
  if (!ok) failures++
  console.log(`  [${mark}] ${name}${detail ? ` — ${detail}` : ""}`)
}

async function main() {
  console.log(`verify-backup: ${file}`)

  const integrity = (await db.$queryRawUnsafe(
    "PRAGMA integrity_check",
  )) as { integrity_check: string }[]
  check(
    "integrity_check",
    integrity.length === 1 && integrity[0].integrity_check === "ok",
    integrity.map((r) => r.integrity_check).join("; ").slice(0, 120),
  )

  const fk = (await db.$queryRawUnsafe(
    "PRAGMA foreign_key_check",
  )) as unknown[]
  check("foreign_key_check", fk.length === 0, `${fk.length} violation(s)`)

  const mode = (await db.$queryRawUnsafe(
    "PRAGMA journal_mode",
  )) as { journal_mode: string }[]
  console.log(`  [info] journal_mode = ${mode[0]?.journal_mode} (app flips WAL on boot)`)

  const [users, orders, ledgerEntries, payouts] = await Promise.all([
    db.user.count(),
    db.order.count(),
    db.ledgerEntry.count(),
    db.payout.count(),
  ])
  console.log(
    `  [info] counters: users=${users} orders=${orders} ledger=${ledgerEntries} payouts=${payouts}`,
  )
  check("non-empty database", users > 0 && ledgerEntries > 0)

  const agg = await db.ledgerEntry.aggregate({
    _sum: { debitMinor: true, creditMinor: true },
  })
  const debits = agg._sum.debitMinor ?? 0
  const credits = agg._sum.creditMinor ?? 0
  check(
    "ledger balanced (Σ debits === Σ credits)",
    debits === credits,
    `debits=${debits} credits=${credits}`,
  )

  await db.$disconnect()

  if (failures > 0) {
    console.error(`verify-backup: ${failures} FAILURE(S) — do NOT trust this backup`)
    process.exit(1)
  }
  console.log("verify-backup: all checks passed")
}

main().catch(async (err) => {
  console.error("verify-backup: FAILED to open/verify:", (err as Error).message)
  await db.$disconnect().catch(() => {})
  process.exit(1)
})
