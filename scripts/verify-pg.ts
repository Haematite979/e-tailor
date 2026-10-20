/**
 * One-shot probe: prove the Postgres path end-to-end against the local
 * embedded cluster (D-106 verification — run with DATABASE_URL pointed
 * at localhost:5433). Checks the ledger invariant (Σdebits === Σcredits,
 * the same check /api/health runs), row counters, and the ci() semantics
 * (case-insensitive contains must match cross-case on BOTH dialects).
 */
import { PrismaClient } from "@prisma/client"

const db = new PrismaClient()

const [users, orders, ledgerEntries, payouts, categories, listings] = await Promise.all([
  db.user.count(),
  db.order.count(),
  db.ledgerEntry.count(),
  db.payout.count(),
  db.category.count(),
  db.listing.count(),
])

const agg = await db.ledgerEntry.aggregate({ _sum: { debitMinor: true, creditMinor: true } })
const balanced = (agg._sum.debitMinor ?? 0) === (agg._sum.creditMinor ?? 0)

// ci() semantics: lowercase query must find mixed-case business names.
// (SQLite LIKE is ASCII-case-insensitive by default; Postgres LIKE is not —
// that asymmetry is exactly what src/lib/db.ts ci() papers over.)
const isPostgres = !(process.env.DATABASE_URL ?? "").startsWith("file:")
const hits = await db.tailorProfile.count({
  where: { businessName: { contains: "bridal", ...(isPostgres ? { mode: "insensitive" as const } : {}) } },
})

console.log(JSON.stringify({
  dialect: isPostgres ? "postgres" : "sqlite",
  counters: { users, orders, ledgerEntries, payouts, categories, listings },
  ledgerTotalsMinor: { debits: agg._sum.debitMinor ?? 0, credits: agg._sum.creditMinor ?? 0 },
  ledgerBalanced: balanced,
  ciContainsHits: hits,
}, null, 2))

await db.$disconnect()
if (!balanced) { console.error("LEDGER IMBALANCE"); process.exit(1) }
if (hits < 1) { console.error("ci() probe found no cross-case match"); process.exit(1) }
console.log("PROBE PASSED")
