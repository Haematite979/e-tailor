#!/usr/bin/env node
/**
 * check-schema-drift — guard the derived pg schema (D-106).
 *
 * prisma/schema.postgres.prisma must be exactly what
 * scripts/gen-pg-schema.mjs would produce from prisma/schema.prisma
 * (pure provider swap + the derived-file header). If someone edited
 * either file without re-deriving, this fails loudly so the SQLite dev
 * schema and the Postgres production schema can never silently diverge.
 *
 * Run: bun run pg:check   (also worth wiring into any future CI)
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const src = readFileSync(path.join(root, 'prisma/schema.prisma'), 'utf8')
const derivedPath = path.join(root, 'prisma/schema.postgres.prisma')

let derived
try {
  derived = readFileSync(derivedPath, 'utf8')
} catch {
  console.error('[pg:check] prisma/schema.postgres.prisma is MISSING — run `bun run pg:schema`')
  process.exit(1)
}

const header = `// ═══ DERIVED FILE — DO NOT EDIT ═══════════════════════════════════════════
// Generated from prisma/schema.prisma by scripts/gen-pg-schema.mjs
// (bun run pg:schema). Pure provider swap: sqlite → postgresql for the
// Supabase production path (D-106). Drift-guarded by bun run pg:check.
// ═════════════════════════════════════════════════════════════════════════
`

const expected = header + src.replace(/provider\s*=\s*"sqlite"/, 'provider = "postgresql"')

if (derived === expected) {
  console.log('[pg:check] prisma/schema.postgres.prisma matches prisma/schema.prisma — no drift')
  process.exit(0)
}

console.error(
  '[pg:check] DRIFT: prisma/schema.postgres.prisma is not the pure provider swap of prisma/schema.prisma.\n' +
    'Either re-derive after schema changes (bun run pg:schema) or, if you hand-edited the pg\n' +
    'schema on purpose, port the change into prisma/schema.prisma instead — it is the source of truth.',
)
process.exit(1)
