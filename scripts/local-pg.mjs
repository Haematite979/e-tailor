#!/usr/bin/env node
/**
 * local-pg — embedded Postgres for local Supabase-parity testing (D-106).
 *
 *   bun run pg:local          # boot .pglocal/ + create db + migrate + wait
 *   bun run pg:local:stop     # stop the cluster from any other terminal
 *
 * Why this exists: dev runs SQLite (file:…), production runs Supabase
 * Postgres (D-106). The dialect split is small but real — `ci()` on
 * string filters, native enums, jsonb, `migrate deploy` instead of
 * `db push` — and this lets you exercise ALL of it locally before ever
 * creating a Supabase project. The embedded binaries come from the
 * `embedded-postgres` devDependency (real postgres, not a mock).
 *
 * Lifecycle:
 *   - Data lives in .pglocal/ (gitignored), port 5433 so a native
 *     local Postgres on 5432 is never disturbed.
 *   - `start` is FOREGROUND (like `next dev`): Ctrl+C is intercepted
 *     by embedded-postgres' exit hooks → SIGINT → fast, graceful
 *     shutdown. The data directory survives (persistent: true).
 *   - `stop` reads .pglocal/postmaster.pid and sends SIGINT directly —
 *     the same signal `pg_ctl stop -m fast` sends — so it works even
 *     if the start terminal died abruptly. No parent process needed.
 *
 * The URL it prints is the only config you need:
 *   DATABASE_URL=postgresql://postgres:postgres@localhost:5433/etailor
 * (no pgbouncer param — that flag is Supavisor-specific, SUPABASE.md §2).
 */
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const DATA_DIR = path.join(root, '.pglocal')
const PORT = 5433
const USER = 'postgres'
const PASSWORD = 'postgres'
const DATABASE = 'etailor'
const URL = `postgresql://${USER}:${PASSWORD}@localhost:${PORT}/${DATABASE}`

// trim() — normalise the CLI token before comparing (cheap hygiene).
const mode = (process.argv[2] ?? 'start').trim()

// ── stop ────────────────────────────────────────────────────────────────────
// Structure note: stop/start are an if / else-if chain ON PURPOSE. The stop
// path parks on a poll interval and must never fall through to the code
// below — and 'stop' !== 'start', so a bare `if (mode === 'stop') {…}` block
// followed by `if (mode !== 'start')` would print "unknown mode" AFTER doing
// its job (a real bug during D-106 verification, caught by pid-stamped
// branch tracing). The else-if makes that failure structurally impossible.
if (mode === 'stop') {
  const pidFile = path.join(DATA_DIR, 'postmaster.pid')
  if (!existsSync(pidFile)) {
    console.log(`[pg:local] no postmaster.pid in ${DATA_DIR} — not running.`)
    process.exit(0)
  }
  const pid = Number.parseInt(readFileSync(pidFile, 'utf8').split('\n')[0], 10)
  if (!Number.isInteger(pid) || pid <= 0) {
    console.error(`[pg:local] corrupt postmaster.pid (first line not a pid) — remove ${pidFile} if no postgres is running.`)
    process.exit(1)
  }
  let alive = true
  try {
    process.kill(pid, 0) // liveness probe — throws ESRCH if gone
  } catch {
    alive = false
  }
  if (!alive) {
    console.error(
      `[pg:local] postmaster.pid points at pid ${pid}, which is not running.\n` +
        `           Stale pidfile after an abrupt kill — remove ${pidFile} and start fresh.`,
    )
    process.exit(1)
  }
  // SIGINT to the postmaster == pg_ctl stop -m fast: disconnect clients,
  // roll back in-flight transactions, exit cleanly. Data dir survives.
  process.kill(pid, 'SIGINT')
  const deadline = Date.now() + 30_000
  const poll = setInterval(() => {
    let still = false
    try {
      process.kill(pid, 0)
      still = true
    } catch {
      /* exited */
    }
    if (!still) {
      clearInterval(poll)
      console.log(`[pg:local] stopped (pid ${pid}, fast shutdown — .pglocal/ data intact).`)
      process.exit(0)
    }
    if (Date.now() > deadline) {
      clearInterval(poll)
      console.error(`[pg:local] pid ${pid} did not exit within 30s — retry, or kill it manually.`)
      process.exit(1)
    }
  }, 250)
  process.on('SIGINT', () => {
    clearInterval(poll)
    process.exit(130)
  })
  // No trailing exit — the poll interval keeps the event loop alive until
  // postgres exits (or the 30s deadline trips), then exits itself.
} else if (mode !== 'start') {
  console.error(`[pg:local] unknown mode "${mode}" — expected "start" or "stop".`)
  process.exit(1)
}

// ── start ───────────────────────────────────────────────────────────────────
const fresh = !existsSync(path.join(DATA_DIR, 'PG_VERSION'))

const pg = new EmbeddedPostgres({
  databaseDir: DATA_DIR,
  port: PORT,
  user: USER,
  password: PASSWORD,
  authMethod: 'password',
  persistent: true,
  onLog: () => {}, // swallow the postmaster's stderr chatter — we print our own progress
  onError: () => {},
})

console.log(`[pg:local] data dir  → ${DATA_DIR}${fresh ? ' (first boot — initdb…)' : ''}`)
if (fresh) await pg.initialise()

console.log('[pg:local] starting   → localhost:' + PORT)
await pg.start()

// createDatabase throws 42P04 when it already exists — that's the normal
// every-boot-after-the-first path, not an error.
try {
  await pg.createDatabase(DATABASE)
  console.log(`[pg:local] database   → created "${DATABASE}"`)
} catch (err) {
  if (!String(err?.code ?? err?.message ?? '').includes('42P04') && !/already exists/i.test(String(err?.message ?? ''))) {
    await pg.stop().catch(() => {})
    throw err
  }
}

// Apply the committed migrations — the exact command Render's
// preDeployCommand runs against Supabase (same schema file, same flow).
console.log('[pg:local] migrations → prisma migrate deploy (schema.postgres.prisma)')
const mig = spawnSync('bunx', ['prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.postgres.prisma'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: URL },
})
if (mig.status !== 0) {
  console.error('[pg:local] migrate deploy failed — stopping the cluster.')
  await pg.stop().catch(() => {})
  process.exit(1)
}

console.log('')
console.log('  ┌─────────────────────────────────────────────────────────────┐')
console.log('  │  Postgres is up. Point the app at it:                       │')
console.log(`  │                                                             │`)
console.log(`  │  DATABASE_URL=${URL}`)
console.log(`  │                                                             │`)
console.log('  │  Paste that into .env (comment out the SQLite line),        │')
console.log('  │  then: bun run dev        # or bun run build + start        │')
console.log('  │                                                             │')
console.log('  │  Ctrl+C here = graceful stop, data persists in .pglocal/.   │')
console.log('  │  Stopped abruptly? bun run pg:local:stop still works.       │')
console.log('  └─────────────────────────────────────────────────────────────┘')
console.log('')

// Foreground park — embedded-postgres' async exit hooks catch Ctrl+C and
// SIGTERM, SIGINT the postmaster (fast shutdown) and only then exit.
await new Promise(() => {})
