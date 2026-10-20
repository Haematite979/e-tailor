import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // Query logging is dev-only (Step 17, D-100): in production every
    // query would be a journal line — the start script tees to
    // server.log — and raw SQL noise hides the errors that matter.
    log: process.env.NODE_ENV === 'production' ? ['error'] : ['query'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

// ── Dialect detection (D-106: SQLite dev default / Supabase Postgres prod) ──
//
// The Prisma client is generated per dialect (`bun run db:generate` for
// SQLite locally, `bun run pg:generate` for Postgres/Supabase — Render's
// build does the latter) and the client refuses a URL of the wrong
// protocol anyway; this constant gates the few runtime dialect
// behaviours that live in app code:
//   - the WAL pragma below (SQLite only — it is a syntax error on PG)
//   - ci() below (Postgres LIKE is case-sensitive; SQLite LIKE is not)
export const dbDialect: 'sqlite' | 'postgres' = (process.env.DATABASE_URL ?? '').startsWith(
  'file:',
)
  ? 'sqlite'
  : 'postgres'

export const isPostgres = dbDialect === 'postgres'

/**
 * Case-insensitivity shim for string filters (D-106).
 *
 * SQLite `LIKE` is ASCII-case-insensitive, so `contains`/`startsWith`/
 * `endsWith` filters have always matched "amaka" against "Amaka". On
 * Postgres `LIKE` is case-sensitive — the same filter silently loses
 * that behaviour unless `mode: 'insensitive'` is passed. And that key
 * is REJECTED at runtime by the SQLite-generated client, so it cannot
 * be hard-coded. Spread this into every user-facing string filter:
 *
 *   { title: { contains: q, ...ci() } }
 *
 * (The optional-key spread type-checks against both generated clients;
 * only the fixture-filter literals in scripts/check-*.ts stay bare —
 * they match exact case by construction.)
 */
export function ci(): { mode: 'insensitive' } | Record<string, never> {
  return isPostgres ? { mode: 'insensitive' } : {}
}

// ── SQLite production pragmas (Step 17, D-100) ─────────────────────────────
//
// Empirically verified against Prisma 6.19 / SQLite 3.46
// (scripts/verify-sqlite-pragmas.ts): the engine (quaint) already sets
//   busy_timeout = 5000   — on EVERY pooled connection
//   foreign_keys = ON     — on EVERY pooled connection (FK enforcement)
// but leaves journal_mode at `delete` (rollback journal). WAL is the
// single-writer-friendly mode: readers never block the writer and vice
// versa, and crash recovery is a WAL replay instead of a rollback hunt.
//
// journal_mode is persistent in the database FILE, so flipping it once
// sticks for every future connection — including processes that never
// run this code (check suites, backup scripts). Idempotent: once in WAL
// the pragma is a no-op returning "wal". Self-healing: a restored /
// freshly-created file is flipped back on next boot.
//
// Postgres (Supabase, D-106) never reaches this block — the dialect gate
// below is not just hygiene: `PRAGMA` is a syntax error on PG and would
// turn every boot into a warning.
//
// synchronous stays at its default FULL even under WAL — launch write
// volume is low, and durability > the last few milliseconds (see
// deploy/OPERATIONS.md "SQLite production notes" for the NORMAL option).
async function enableWal(): Promise<void> {
  try {
    const rows = (await db.$queryRawUnsafe(
      'PRAGMA journal_mode=WAL',
    )) as { journal_mode?: string }[]
    const mode = rows[0]?.journal_mode ?? 'unknown'
    if (mode !== 'wal') {
      console.warn(`[db] journal_mode could not be switched (got "${mode}") — staying on ${mode}`)
    }
  } catch (err) {
    // Never fatal: the app runs fine on the rollback journal; next boot retries.
    console.warn('[db] PRAGMA journal_mode=WAL failed:', (err as Error).message)
  }
}

if (dbDialect === 'sqlite') void enableWal()
