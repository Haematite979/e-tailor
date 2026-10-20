#!/usr/bin/env node
/**
 * gen-pg-schema — derive prisma/schema.postgres.prisma (D-106).
 *
 * The Postgres schema is a PURE provider swap of prisma/schema.prisma
 * (verified during D-106: zero type changes were needed — enums go
 * native on PG, Json maps to jsonb, every scalar ported as-is). Keeping
 * it derived (instead of hand-maintained) means one source of truth for
 * models; scripts/check-schema-drift.mjs guards the invariant in CI-ish
 * runs (`bun run pg:check`).
 *
 * The single-writer SQLite schema stays the dev default; this file is
 * what Render's build generates the production client from.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(path.join(root, 'prisma/schema.prisma'), 'utf8')

const SWAPPED = 'provider = "postgresql"'
if (!/provider\s*=\s*"sqlite"/.test(src)) {
  console.error('[pg:schema] prisma/schema.prisma is not sqlite — refusing to derive (nothing to swap?)')
  process.exit(1)
}

const out = src.replace(/provider\s*=\s*"sqlite"/, SWAPPED)

const header = `// ═══ DERIVED FILE — DO NOT EDIT ═══════════════════════════════════════════
// Generated from prisma/schema.prisma by scripts/gen-pg-schema.mjs
// (bun run pg:schema). Pure provider swap: sqlite → postgresql for the
// Supabase production path (D-106). Drift-guarded by bun run pg:check.
// ═════════════════════════════════════════════════════════════════════════
`

writeFileSync(path.join(root, 'prisma/schema.postgres.prisma'), header + out)
console.log('[pg:schema] wrote prisma/schema.postgres.prisma (provider swapped to postgresql)')
