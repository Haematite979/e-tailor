#!/usr/bin/env node
/**
 * prebuild — dialect-aware Prisma client gate (D-107).
 *
 * Failure it kills: `next build` collects page data by importing every
 * route module, and every route imports `@/lib/db`. When the generated
 * client in node_modules/.prisma is missing (fresh clone; a deploy
 * environment whose build command skips `prisma generate`) the whole
 * build dies with the notoriously cryptic
 *
 *   Error: Failed to collect page data for /api/files/kyc/[name]
 *
 * (the route named is just whichever page-data worker failed first).
 * It also heals the stale-dialect trap: flipping DATABASE_URL between
 * SQLite (dev) and Supabase Postgres (prod) without regenerating the
 * matching client.
 *
 * Rule (mirrors dbDialect in src/lib/db.ts):
 *   DATABASE_URL unset or file:…   → generate the SQLite client
 *                                    (dev default; also keeps the
 *                                    DB-free build proof, D-105)
 *   postgres:// | postgresql://…   → generate the Postgres client from
 *                                    the derived schema (Supabase, D-106)
 *   anything else                  → hard error with a fix-it message
 *
 * Runs from `bun run build`, `bun run dev` and postinstall — so a plain
 * `bun install && bun run build` (or dev) works everywhere: fresh clone,
 * manual Render web service, CI. The Blueprint's explicit
 * `bunx prisma generate --schema …` stays as belt-and-suspenders.
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const url = process.env.DATABASE_URL ?? ''
const isPg = /^postgres(ql)?:\/\//.test(url)
const schema = isPg ? 'prisma/schema.postgres.prisma' : 'prisma/schema.prisma'

if (!isPg && url && !url.startsWith('file:')) {
  console.error(
    `[prebuild] Unrecognised DATABASE_URL protocol "${url.split(':')[0]}:" — ` +
      'expected file:… (SQLite) or postgresql://… (Supabase). ' +
      'Fix the env var, then rebuild.',
  )
  process.exit(1)
}
if (isPg && !existsSync(path.join(root, schema))) {
  console.error(
    `[prebuild] DATABASE_URL is Postgres but ${schema} is missing — ` +
      'run `bun run pg:schema` to derive it from prisma/schema.prisma, then rebuild.',
  )
  process.exit(1)
}

const which = isPg ? 'Postgres (Supabase)' : url ? 'SQLite' : 'unset → SQLite dev default'
console.log(`[prebuild] DATABASE_URL ${which} → bunx prisma generate --schema ${schema}`)

const res = spawnSync('bunx', ['prisma', 'generate', '--schema', schema], {
  cwd: root,
  stdio: 'inherit',
})
if (res.error) {
  console.error('[prebuild] Could not launch `bunx prisma generate`:', res.error.message)
  process.exit(1)
}
process.exit(res.status ?? 0)
