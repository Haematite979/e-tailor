/**
 * D-099 — online backup, dialect-branched (D-106).
 *
 *   bun scripts/backup.ts [--out DIR]
 *
 * What it does (safe on a RUNNING server — no locks held):
 *   1. DB snapshot, by dialect:
 *        SQLite  — `VACUUM INTO '<file>'`: SQLite's own online snapshot
 *                  (≥ 3.27), a consistent point-in-time copy while writes
 *                  continue. The SQLite-sanctioned hot-backup primitive.
 *        Postgres — `pg_dump --format=custom` (compressed, pg_restore-
 *                  able). pg_dump MISSING on the host is an honest SKIPPED
 *                  (recorded in the manifest), not a crash; a real pg_dump
 *                  FAILURE is fatal, same discipline as the uploads tar.
 *   2. tar czf the uploads root (portfolio + KYC + receipts).
 *   3. Write a JSON manifest beside them: SHA-256 of both artifacts,
 *      row counters, the ledger-balance invariant, sizes, versions.
 *   4. Retention: keep the newest backup overall, the newest per
 *      calendar day for the last 7 days, and the newest per ISO week
 *      for the last 4 weeks. Everything else is deleted.
 *
 * Env: DATABASE_URL (file:… SQLite / postgres://… Supabase),
 *      UPLOAD_DIR (default <cwd>/uploads),
 *      BACKUP_DIR or --out (default <cwd>/backups).
 * Supabase-side backups/restore (incl. the Pro plan's daily snapshots):
 * deploy/SUPABASE.md §7. Litestream (SQLite continuous replication):
 * deploy/OPERATIONS.md "Backups".
 */
import { promises as fs } from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { spawn } from "node:child_process"

import { PrismaClient } from "@prisma/client"

// ── paths ───────────────────────────────────────────────────────────────────

function dbPathFromUrl(url: string): string {
  let p = url.trim()
  if (p.startsWith("file:")) p = p.slice(5)
  const q = p.indexOf("?")
  if (q !== -1) p = p.slice(0, q)
  // strip the SQLite URL scheme's leading ://host if any
  return path.resolve(p)
}

const args = process.argv.slice(2)
const outIdx = args.indexOf("--out")
const BACKUP_DIR = path.resolve(
  outIdx !== -1 ? args[outIdx + 1] : process.env.BACKUP_DIR ?? "backups",
)
const DB_URL = process.env.DATABASE_URL ?? "file:db/custom.db"
const DIALECT: "sqlite" | "postgres" = DB_URL.startsWith("file:") ? "sqlite" : "postgres"
const DB_PATH = dbPathFromUrl(DB_URL)

/** Postgres source label for the manifest — host/db only, never credentials. */
function pgSourceLabel(url: string): string {
  try {
    const u = new URL(url)
    return `${u.host}${u.pathname}`
  } catch {
    return "postgres (unparseable URL)"
  }
}

// Bun auto-loads .env — mirror the app's upload resolution (storage.ts).
const UPLOAD_DIR = path.resolve(
  process.env.UPLOAD_DIR ?? path.join(process.cwd(), "uploads"),
)

const ts = new Date()
const stamp = [
  ts.getFullYear(),
  String(ts.getMonth() + 1).padStart(2, "0"),
  String(ts.getDate()).padStart(2, "0"),
].join("") + "-" + [
  String(ts.getHours()).padStart(2, "0"),
  String(ts.getMinutes()).padStart(2, "0"),
  String(ts.getSeconds()).padStart(2, "0"),
].join("")

const dbBackup = path.join(BACKUP_DIR, `etailor-${stamp}.${DIALECT === "postgres" ? "dump" : "db"}`)
const uploadsBackup = path.join(BACKUP_DIR, `etailor-${stamp}.uploads.tar.gz`)
const manifestPath = path.join(BACKUP_DIR, `etailor-${stamp}.json`)

// ── helpers ─────────────────────────────────────────────────────────────────

async function sha256(file: string): Promise<string> {
  const h = createHash("sha256")
  h.update(await fs.readFile(file))
  return h.digest("hex")
}

function sqlStringLiteral(s: string): string {
  return `'${s.replaceAll("'", "''")}'`
}

function run(cmd: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd[0], cmd.slice(1))
    let stderr = ""
    p.stderr.on("data", (d) => (stderr += d.toString()))
    p.on("error", reject)
    p.on("close", (code) => resolve({ code: code ?? 1, stderr }))
  })
}

// ── retention ───────────────────────────────────────────────────────────────
// A "backup" is the artifact set db|dump + tar + json sharing a timestamp. Kept rules:
//   * the newest backup overall — always
//   * for each of the last 7 calendar days: that day's newest
//   * for each of the last 4 ISO weeks: that week's newest
// Anything else goes.
interface BackupTriple {
  stamp: string // etailor-YYYYMMDD-HHMMSS
  files: string[] // absolute paths that exist
  time: Date
}

function isoWeekKey(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7)
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`
}

async function applyRetention(dir: string): Promise<{ kept: string[]; deleted: string[] }> {
  const entries = await fs.readdir(dir)
  const stamps = new Map<string, BackupTriple>()
  for (const name of entries) {
    const m = /^etailor-(\d{8}-\d{6})\.(db|dump|uploads\.tar\.gz|json)$/.exec(name)
    if (!m) continue
    const stamp = m[1]
    if (!stamps.has(stamp)) {
      const time = new Date(
        Number(stamp.slice(0, 4)), Number(stamp.slice(4, 6)) - 1, Number(stamp.slice(6, 8)),
        Number(stamp.slice(9, 11)), Number(stamp.slice(11, 13)), Number(stamp.slice(13, 15)),
      )
      stamps.set(stamp, { stamp, files: [], time })
    }
    stamps.get(stamp)!.files.push(path.join(dir, name))
  }
  const all = [...stamps.values()].sort((a, b) => b.time.getTime() - a.time.getTime())
  if (all.length === 0) return { kept: [], deleted: [] }

  const keep = new Set<string>()
  keep.add(all[0].stamp) // newest overall

  const dayKey = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  const seenDays = new Set<string>()
  const seenWeeks = new Set<string>()
  const now = Date.now()
  for (const b of all) {
    const ageDays = (now - b.time.getTime()) / 86400000
    const dk = dayKey(b.time)
    if (ageDays <= 7 && !seenDays.has(dk)) {
      seenDays.add(dk)
      keep.add(b.stamp)
    }
    const wk = isoWeekKey(b.time)
    if (ageDays <= 28 && !seenWeeks.has(wk)) {
      seenWeeks.add(wk)
      keep.add(b.stamp)
    }
  }

  const deleted: string[] = []
  for (const b of all) {
    if (keep.has(b.stamp)) continue
    for (const f of b.files) {
      try {
        await fs.unlink(f)
        deleted.push(path.basename(f))
      } catch {
        /* already gone */
      }
    }
  }
  return {
    kept: [...keep].sort().reverse(),
    deleted,
  }
}

// ── main ────────────────────────────────────────────────────────────────────

async function main() {
  const db = new PrismaClient()
  try {
    await fs.mkdir(BACKUP_DIR, { recursive: true })

    // 1. DB snapshot — dialect-branched (D-106)
    let dbOk: boolean | null = true // null = honestly skipped
    if (DIALECT === "sqlite") {
      await db.$queryRawUnsafe(`VACUUM INTO ${sqlStringLiteral(dbBackup)}`)
    } else {
      // Custom format: compressed, pg_restore-able, catalog-safe. A missing
      // pg_dump binary is an environment gap — record SKIPPED and keep the
      // uploads + manifest (the run is still useful). A pg_dump FAILURE is
      // a real error and fails the run like a failed tar.
      try {
        const r = await run(["pg_dump", "--format=custom", "--file", dbBackup, DB_URL])
        if (r.code !== 0) throw new Error(`pg_dump exited ${r.code}: ${r.stderr.trim()}`)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") {
          dbOk = null
          console.warn(
            "[backup] pg_dump not found — DB snapshot SKIPPED (uploads + manifest still written; see deploy/SUPABASE.md §7)",
          )
        } else throw err
      }
    }

    // 2. uploads archive (tar preserves modes — KYC files are 0600)
    let uploadsOk: boolean | null = null
    try {
      await fs.access(UPLOAD_DIR)
      const r = await run(["tar", "czf", uploadsBackup, "-C", UPLOAD_DIR, "."])
      uploadsOk = r.code === 0
      if (!uploadsOk) console.error("[backup] tar stderr:", r.stderr)
    } catch {
      uploadsOk = null // no uploads dir — record, don't fail
    }

    // 3. manifest (counters read AFTER the snapshot: best-effort context,
    //    never a correctness claim about the snapshot itself)
    const [users, orders, ledgerEntries, payouts] = await Promise.all([
      db.user.count(),
      db.order.count(),
      db.ledgerEntry.count(),
      db.payout.count(),
    ])
    const agg = await db.ledgerEntry.aggregate({
      _sum: { debitMinor: true, creditMinor: true },
    })
    const sqliteVersion =
      DIALECT === "sqlite"
        ? (
            (await db.$queryRawUnsafe("SELECT sqlite_version() AS v")) as { v: string }[]
          )[0].v
        : null
    const pgVersion =
      DIALECT === "postgres"
        ? String(
            (
              (await db.$queryRawUnsafe(
                "SELECT current_setting('server_version') AS v",
              )) as { v: string }[]
            )[0].v,
          )
        : null

    const manifest = {
      app: "e-tailor",
      dialect: DIALECT,
      createdAt: ts.toISOString(),
      dbFile: dbOk === null ? "SKIPPED (pg_dump not found)" : path.basename(dbBackup),
      dbSha256: dbOk ? await sha256(dbBackup) : null,
      dbBytes: dbOk ? (await fs.stat(dbBackup)).size : null,
      uploadsTar:
        uploadsOk === null ? null : uploadsOk ? path.basename(uploadsBackup) : "FAILED",
      uploadsSha256: uploadsOk ? await sha256(uploadsBackup) : null,
      uploadsBytes: uploadsOk ? (await fs.stat(uploadsBackup)).size : null,
      counters: { users, orders, ledgerEntries, payouts },
      ledgerBalanced:
        (agg._sum.debitMinor ?? 0) === (agg._sum.creditMinor ?? 0),
      ledgerTotalsMinor: {
        debits: agg._sum.debitMinor ?? 0,
        credits: agg._sum.creditMinor ?? 0,
      },
      sqliteVersion,
      pgVersion,
      source:
        DIALECT === "sqlite"
          ? { dbPath: DB_PATH, uploadDir: UPLOAD_DIR }
          : { database: pgSourceLabel(DB_URL), uploadDir: UPLOAD_DIR },
    }
    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n")

    // 4. retention
    const { kept, deleted } = await applyRetention(BACKUP_DIR)

    console.log(
      dbOk === null
        ? `[backup] snapshot  → SKIPPED (pg_dump not found on this host)`
        : `[backup] snapshot  → ${dbBackup} (${manifest.dbBytes} bytes)`,
    )
    console.log(
      uploadsOk === null
        ? `[backup] uploads    → none (${UPLOAD_DIR} does not exist)`
        : `[backup] uploads    → ${uploadsOk ? uploadsBackup : "TAR FAILED"}`,
    )
    console.log(`[backup] manifest  → ${manifestPath}`)
    console.log(
      `[backup] counters   → users=${users} orders=${orders} ledger=${ledgerEntries} payouts=${payouts} balanced=${manifest.ledgerBalanced}`,
    )
    console.log(`[backup] retention → kept ${kept.length}, deleted ${deleted.length}`)
    for (const d of deleted) console.log(`            - ${d}`)

    if (uploadsOk === false) {
      console.error("[backup] FAIL: uploads tar failed")
      process.exit(1)
    }
  } finally {
    await db.$disconnect()
  }
}

main().catch((err) => {
  console.error("[backup] FAILED:", err)
  process.exit(1)
})
