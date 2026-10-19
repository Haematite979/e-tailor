/**
 * Step 17 (D-100) — empirical verification of what Prisma 6 + quaint
 * already guarantee on SQLite, BEFORE adding any pragmas to db.ts.
 *
 * Reports (per pooled connection, twice, to see per-connection variance):
 *   journal_mode, busy_timeout, foreign_keys, synchronous, page_size,
 *   sqlite_version, and the current pool's connection count.
 *
 * Run: bun scripts/verify-sqlite-pragmas.ts
 */
import { PrismaClient } from "@prisma/client"

async function probe(label: string, client: PrismaClient) {
  const rows: Record<string, unknown> = {}
  for (const p of [
    "journal_mode",
    "busy_timeout",
    "foreign_keys",
    "synchronous",
    "page_size",
  ]) {
    try {
      const r = (await client.$queryRawUnsafe(`PRAGMA ${p}`)) as Record<
        string,
        unknown
      >[]
      rows[p] = r[0]?.[Object.keys(r[0])[0] as string]
    } catch (e) {
      rows[p] = `ERROR: ${(e as Error).message}`
    }
  }
  try {
    const v = (await client.$queryRawUnsafe(
      "SELECT sqlite_version() AS v",
    )) as { v: string }[]
    rows.sqlite_version = v[0].v
  } catch {
    rows.sqlite_version = "ERROR"
  }
  console.log(`\n[${label}]`)
  for (const [k, v] of Object.entries(rows)) console.log(`  ${k.padEnd(14)} = ${v}`)
}

async function main() {
  const a = new PrismaClient()
  await probe("client A / first connection", a)

  // A second, concurrently-held client forces the pool (or a second
  // connection) to coexist — reveals whether per-connection pragmas
  // (busy_timeout, foreign_keys) are set on EVERY connection or only
  // the first.
  const b = new PrismaClient()
  await Promise.all([
    a.$queryRawUnsafe("SELECT 1"),
    b.$queryRawUnsafe("SELECT 1"),
  ])
  await probe("client A (concurrent with B)", a)
  await probe("client B", b)

  await a.$disconnect()
  await b.$disconnect()
}

main()
