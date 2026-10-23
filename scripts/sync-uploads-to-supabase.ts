/**
 * One-shot migration tool: local disk uploads -> Supabase Storage (D-108).
 *
 * WHY THIS EXISTS
 *   The seed (and any pre-free-tier local testing) stored upload bytes on
 *   DISK via saveBuffer's default provider. On the Render FREE tier the
 *   app runs STORAGE_PROVIDER=supabase, so those DB-referenced files
 *   (`/api/files/<kind>/<name>`) must exist as objects
 *   `<bucket>/<kind>/<name>` in Supabase Storage or reads 404.
 *
 *   This script copies every local upload into the matching bucket with
 *   the SAME object key the app derives (`<kind>/<name>`) — DB rows and
 *   signed-URL logic stay untouched (D-022 seam).
 *
 * SCOPE
 *   - Only files matching FILENAME_RE (32-hex + known ext) are synced;
 *     probe/temp files (.health-probe-*) are skipped.
 *   - Upsert semantics: re-running is safe and idempotent.
 *   - Every object is verified by a GET + byte-length compare after PUT.
 *
 * USAGE
 *   SUPABASE_URL=https://<ref>.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=<service_role> \
 *   bun scripts/sync-uploads-to-supabase.ts [--dry-run] [--root <dir>]
 *
 *   --root   source dir (default: UPLOAD_DIR or ./uploads)
 *   --dry-run  list what would be uploaded, touch nothing
 */
import { readdir, readFile, stat } from "node:fs/promises"
import path from "node:path"

import { CONTENT_TYPE_BY_EXT, FILENAME_RE, type UploadKind } from "../src/lib/storage"

// Mirrors storage.ts (not exported there — keep the tool self-contained so
// it stays valid even if the provider internals are ever refactored).
const PRIVATE_KINDS: readonly UploadKind[] = ["kyc", "milestone", "chat", "dispute"]
const KINDS: readonly UploadKind[] = [
  "portfolio",
  "listing",
  "kyc",
  "milestone",
  "chat",
  "review",
  "dispute",
]

const args = process.argv.slice(2)
const DRY_RUN = args.includes("--dry-run")
const rootIdx = args.indexOf("--root")
const ROOT = path.resolve(
  rootIdx >= 0 ? args[rootIdx + 1] : (process.env.UPLOAD_DIR ?? "uploads"),
)

const SUPABASE_URL = (process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "")
const SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim()
const BUCKET_PUBLIC = (process.env.SUPABASE_BUCKET_PUBLIC ?? "e-tailor-public").trim()
const BUCKET_PRIVATE = (process.env.SUPABASE_BUCKET_PRIVATE ?? "e-tailor-private").trim()

if (!DRY_RUN && (!SUPABASE_URL || !SERVICE_KEY)) {
  console.error(
    "sync-uploads: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required " +
      "(service_role — server-side only). Re-run with --dry-run to preview.",
  )
  process.exit(1)
}

type Task = { kind: UploadKind; name: string; bucket: string; file: string; bytes: number }

const tasks: Task[] = []
for (const kind of KINDS) {
  const dir = path.join(ROOT, kind)
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch {
    continue // kind dir absent — nothing to sync
  }
  for (const name of entries) {
    if (!FILENAME_RE.test(name)) continue // skips probes/temp/junk
    const file = path.join(dir, name)
    const s = await stat(file)
    if (!s.isFile()) continue
    tasks.push({
      kind,
      name,
      bucket: PRIVATE_KINDS.includes(kind) ? BUCKET_PRIVATE : BUCKET_PUBLIC,
      file,
      bytes: s.size,
    })
  }
}

if (tasks.length === 0) {
  console.log(`sync-uploads: no syncable files under ${ROOT} — nothing to do.`)
  process.exit(0)
}

console.log(
  `sync-uploads: ${tasks.length} file(s) from ${ROOT} -> ${SUPABASE_URL || "(dry-run)"}` +
    (DRY_RUN ? "  [DRY RUN]" : ""),
)

let ok = 0
const failures: string[] = []
const TIMEOUT_MS = 30_000

for (const t of tasks) {
  const label = `${t.bucket}/${t.kind}/${t.name} (${t.bytes} B)`
  if (DRY_RUN) {
    console.log(`  would upload  ${label}`)
    ok++
    continue
  }
  try {
    const body = new Uint8Array(await readFile(t.file))
    const mime = CONTENT_TYPE_BY_EXT[t.name.split(".").pop() ?? ""] ?? "application/octet-stream"
    const put = await fetch(
      `${SUPABASE_URL}/storage/v1/object/${t.bucket}/${t.kind}/${t.name}`,
      {
        method: "POST",
        headers: {
          // apikey + Bearer — new sb_secret_* keys require the apikey header
          // on current Storage builds (Bearer alone 403s, live-verified).
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
          "Content-Type": mime,
          "x-upsert": "true",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      },
    )
    if (!put.ok) {
      const text = (await put.text()).slice(0, 160).replace(/\s+/g, " ")
      throw new Error(`PUT ${put.status} ${put.statusText}${text ? `: ${text}` : ""}`)
    }
    // Verify: GET back and compare byte length.
    const got = await fetch(
      `${SUPABASE_URL}/storage/v1/object/${t.bucket}/${t.kind}/${t.name}`,
      {
        headers: {
          // apikey + Bearer — new sb_secret_* keys require the apikey header
          // on current Storage builds (Bearer alone 403s, live-verified).
          apikey: SERVICE_KEY,
          Authorization: `Bearer ${SERVICE_KEY}`,
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      },
    )
    if (!got.ok) throw new Error(`verify GET ${got.status} ${got.statusText}`)
    const back = await got.arrayBuffer()
    if (back.byteLength !== body.byteLength) {
      throw new Error(`verify length mismatch (${back.byteLength} != ${body.byteLength})`)
    }
    console.log(`  uploaded     ${label}`)
    ok++
  } catch (err) {
    console.error(`  FAILED       ${label}: ${(err as Error).message}`)
    failures.push(label)
  }
}

console.log(
  `sync-uploads: ${ok}/${tasks.length} synced` +
    (DRY_RUN ? " (dry run)" : "") +
    (failures.length ? ` — ${failures.length} FAILED` : " — all verified"),
)
if (failures.length) process.exit(1)
