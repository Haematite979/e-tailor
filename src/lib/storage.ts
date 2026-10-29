/**
 * File storage (Step 5).
 *
 * Spec Section 2 calls for S3-compatible storage: a public bucket for
 * portfolio photos and a PRIVATE bucket for KYC documents with
 * short-lived signed URLs and access logging. Two interchangeable
 * providers implement the SAME surface — `saveBuffer` / `readStored` /
 * `deleteStored` (D-022: call sites never change):
 *
 *   disk      — the launch target: local persistent volume (D-001),
 *               UPLOAD_DIR (default `<cwd>/uploads`, `/data/uploads` on
 *               the Render paid plan / VM). Selected by default.
 *   supabase  — Supabase Storage REST (S3-compatible semantics, zero new
 *               dependencies): public kinds -> SUPABASE_BUCKET_PUBLIC,
 *               private kinds -> SUPABASE_BUCKET_PRIVATE. Selected with
 *               STORAGE_PROVIDER=supabase; needs SUPABASE_URL +
 *               SUPABASE_SERVICE_ROLE_KEY. This is the Render FREE-tier
 *               path (no persistent disk attaches to free instances).
 *
 * Object path inside a bucket mirrors the disk layout exactly:
 *   <kind>/<32-hex>.<ext>   e.g. `kyc/ab12….pdf`, `listing/ab12….png`
 * Public kinds: portfolio, listing, review, request. Private kinds: kyc,
 * milestone, chat, dispute.
 *
 * Every read still flows through `/api/files/<kind>/<name>` routes (the
 * permission + audit layer) — public-bucket URLs are never exposed and
 * DB-stored paths keep their `/api/files/...` shape under both
 * providers. Signed URLs (below) are APP-issued HMACs on those paths and
 * are provider-independent.
 *
 * Filenames are unguessable random hex; KYC reads additionally require
 * an HMAC signature derived from NEXTAUTH_SECRET with a short expiry.
 * Milestone photos get the same treatment with their own domain label —
 * readable only by that order's customer and tailor (Step 10, spec 3.5).
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises"
import path from "node:path"

export type UploadKind =
  | "portfolio"
  | "listing"
  | "kyc"
  | "milestone"
  | "chat"
  | "review"
  | "dispute"
  | "request"

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
}

/** Bytes every supported format starts with (sniffed — never trust the
 *  declared content type; Section 13 content-mod hygiene). */
const MAGIC: { mime: string; bytes: number[] }[] = [
  { mime: "image/jpeg", bytes: [0xff, 0xd8, 0xff] },
  { mime: "image/png", bytes: [0x89, 0x50, 0x4e, 0x47] },
  { mime: "image/webp", bytes: [0x52, 0x49, 0x46, 0x46] }, // RIFF…WEBP
  { mime: "application/pdf", bytes: [0x25, 0x50, 0x44, 0x46] }, // %PDF
]

export const ALLOWED_MIME: Record<UploadKind, readonly string[]> = {
  portfolio: ["image/jpeg", "image/png", "image/webp"],
  listing: ["image/jpeg", "image/png", "image/webp"],
  kyc: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
  milestone: ["image/jpeg", "image/png", "image/webp"],
  chat: ["image/jpeg", "image/png", "image/webp"],
  // Review photos render on the PUBLIC storefront — public bucket
  // semantics (Step 12, spec 3.8); the submit action re-verifies order
  // ownership before a Review row references them.
  review: ["image/jpeg", "image/png", "image/webp"],
  // Dispute evidence is PRIVATE — readable only by the two parties and
  // admins via short-lived signed URLs (Step 14, spec 3.9; chat-mode
  // semantics, D-075). The message action re-verifies dispute membership
  // before a DisputeMessage row references them.
  dispute: ["image/jpeg", "image/png", "image/webp"],
  // Request-board inspiration photos are PUBLIC (same bucket semantics as
  // portfolio — the whole board's tailors see the brief). The create/edit
  // action re-verifies brief ownership before a CustomRequest row
  // references them (D-112).
  request: ["image/jpeg", "image/png", "image/webp"],
}

export const MAX_UPLOAD_BYTES: Record<UploadKind, number> = {
  portfolio: 8 * 1024 * 1024,
  listing: 8 * 1024 * 1024,
  kyc: 10 * 1024 * 1024,
  milestone: 8 * 1024 * 1024,
  chat: 8 * 1024 * 1024,
  review: 8 * 1024 * 1024,
  dispute: 8 * 1024 * 1024,
  request: 8 * 1024 * 1024,
}

export function uploadRoot(): string {
  return process.env.UPLOAD_DIR
    ? path.resolve(process.env.UPLOAD_DIR)
    : path.join(process.cwd(), "uploads")
}

function kindDir(kind: UploadKind): string {
  return path.join(uploadRoot(), kind)
}

// ---------------------------------------------------------------------------
// Provider selection (D-108) — lazily evaluated so a wrong/missing config
// never breaks `next build` (route modules import this file; module-level
// throws are the D-107 "Failed to collect page data" failure mode).
// ---------------------------------------------------------------------------

export type StorageProvider = "disk" | "supabase"

export function storageProvider(): StorageProvider {
  const raw = (process.env.STORAGE_PROVIDER ?? "disk").trim().toLowerCase()
  if (raw !== "disk" && raw !== "supabase") {
    throw new Error(`STORAGE_PROVIDER must be "disk" or "supabase", got "${raw}"`)
  }
  return raw
}

/** Kinds whose bytes are NOT public (everything else is public-bucket). */
const PRIVATE_KINDS: readonly UploadKind[] = ["kyc", "milestone", "chat", "dispute"]

type SupabaseConfig = {
  url: string
  key: string
  publicBucket: string
  privateBucket: string
}

function supabaseConfig(): SupabaseConfig {
  const url = (process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "")
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim()
  if (!url || !key) {
    throw new Error(
      "STORAGE_PROVIDER=supabase requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY " +
        "(service_role key — server-side only, never NEXT_PUBLIC)",
    )
  }
  const publicBucket = (process.env.SUPABASE_BUCKET_PUBLIC ?? "e-tailor-public").trim()
  const privateBucket = (process.env.SUPABASE_BUCKET_PRIVATE ?? "e-tailor-private").trim()
  return { url, key, publicBucket, privateBucket }
}

function bucketFor(kind: UploadKind, cfg: SupabaseConfig): string {
  return PRIVATE_KINDS.includes(kind) ? cfg.privateBucket : cfg.publicBucket
}

const SB_TIMEOUT_MS = 30_000

/** Supabase Storage object key for an upload — mirrors the disk layout. */
function objectPath(kind: UploadKind, name: string): string {
  return `${kind}/${name}`
}

async function supabaseFetch(
  cfg: SupabaseConfig,
  bucket: string,
  kind: UploadKind,
  name: string,
  method: "GET" | "POST" | "DELETE",
  body?: BodyInit,
  mime?: string,
): Promise<Response> {
  const res = await fetch(
    `${cfg.url}/storage/v1/object/${bucket}/${objectPath(kind, name)}`,
    {
      method,
      headers: {
        // apikey + Bearer (what supabase-js sends): legacy JWT keys accept
        // either, but the NEW sb_secret_* keys are only recognised from the
        // `apikey` header on current Storage builds — Bearer alone 403s with
        // "Invalid Compact JWS" (found live against lblmvrebnegztksjflxd).
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
        ...(method === "POST"
          ? {
              "Content-Type": mime ?? "application/octet-stream",
              "x-upsert": "true", // names are random; upsert keeps retries deterministic
              "Cache-Control": "public, max-age=31536000, immutable",
            }
          : {}),
      },
      body,
      signal: AbortSignal.timeout(SB_TIMEOUT_MS),
      // Service-key object API — nothing cacheable, no cross-origin caller.
      cache: "no-store",
    },
  )
  return res
}

function describe(res: Response, text: string): string {
  const snippet = text.slice(0, 200).replace(/\s+/g, " ").trim()
  return `Supabase Storage ${res.status} ${res.statusText}${snippet ? `: ${snippet}` : ""}`
}

export const FILENAME_RE = /^[a-f0-9]{32}\.(jpg|png|webp|pdf)$/

/** Detect the real content type from magic bytes; null = unsupported. */
export function sniffMime(buffer: Buffer): string | null {
  for (const { mime, bytes } of MAGIC) {
    if (bytes.every((b, i) => buffer[i] === b)) {
      // RIFF container must actually be WEBP (bytes 8..11 = "WEBP")
      if (mime === "image/webp") {
        const tag = buffer.subarray(8, 12).toString("ascii")
        if (tag !== "WEBP") continue
      }
      return mime
    }
  }
  return null
}

export type StoredFile = {
  /** Bare filename, e.g. `ab12….png` */
  name: string
  /** Storable URL path, e.g. `/api/files/kyc/ab12….png` */
  url: string
  mime: string
  bytes: number
}

export async function saveBuffer(
  kind: UploadKind,
  buffer: Buffer,
  mime: string,
): Promise<StoredFile> {
  if (!ALLOWED_MIME[kind].includes(mime)) {
    throw new Error(`Unsupported content type for ${kind}: ${mime}`)
  }
  const name = `${randomBytes(16).toString("hex")}.${EXT_BY_MIME[mime]}`
  if (storageProvider() === "supabase") {
    const cfg = supabaseConfig()
    const bucket = bucketFor(kind, cfg)
    const res = await supabaseFetch(cfg, bucket, kind, name, "POST", new Uint8Array(buffer), mime)
    if (!res.ok) throw new Error(describe(res, await res.text()))
  } else {
    const dir = kindDir(kind)
    await mkdir(dir, { recursive: true, mode: 0o755 })
    // Private docs: no group/other access (best effort on shared hosting).
    await writeFile(path.join(dir, name), buffer, { mode: kind === "kyc" ? 0o600 : 0o644 })
  }
  return { name, url: `/api/files/${kind}/${name}`, mime, bytes: buffer.byteLength }
}

export async function readStored(kind: UploadKind, name: string): Promise<Buffer | null> {
  if (!FILENAME_RE.test(name)) return null // also blocks path traversal
  if (storageProvider() === "supabase") {
    const cfg = supabaseConfig()
    const bucket = bucketFor(kind, cfg)
    const res = await supabaseFetch(cfg, bucket, kind, name, "GET")
    if (res.status === 404) return null // mirrors disk ENOENT -> 404 at the route
    if (!res.ok) throw new Error(describe(res, await res.text()))
    return Buffer.from(await res.arrayBuffer())
  }
  try {
    return await readFile(path.join(kindDir(kind), name))
  } catch {
    return null
  }
}

export async function deleteStored(kind: UploadKind, name: string): Promise<void> {
  if (!FILENAME_RE.test(name)) return
  try {
    if (storageProvider() === "supabase") {
      const cfg = supabaseConfig()
      const bucket = bucketFor(kind, cfg)
      const res = await supabaseFetch(cfg, bucket, kind, name, "DELETE")
      // 404 = already gone — fine; anything else surfaces below.
      if (!res.ok && res.status !== 404) throw new Error(describe(res, await res.text()))
    } else {
      await unlink(path.join(kindDir(kind), name))
    }
  } catch {
    // already gone / unreachable — deletes stay best-effort under both
    // providers (parity with the disk unlink catch-all)
  }
}

// ---------------------------------------------------------------------------
// Storage probe — the `/api/health` uploads check (D-097). Provider-aware:
// disk = probe-file round-trip in UPLOAD_DIR; supabase = upload + read +
// delete of a probe object in the private bucket (proves creds, network,
// and write access in one round trip).
// ---------------------------------------------------------------------------

export async function probeStorage(): Promise<{ ok: boolean; ms: number; detail: string }> {
  const t0 = Date.now()
  try {
    if (storageProvider() === "supabase") {
      const cfg = supabaseConfig()
      const bucket = cfg.privateBucket
      const name = `.health-probe-${Date.now()}.png`
      const probe = Buffer.from([0x89, 0x50, 0x4e, 0x47])
      const put = await supabaseFetch(cfg, bucket, "kyc", name, "POST", probe, "image/png")
      if (!put.ok) throw new Error(describe(put, await put.text()))
      const got = await supabaseFetch(cfg, bucket, "kyc", name, "GET")
      if (got.status === 404) throw new Error("probe object vanished after upload")
      if (!got.ok) throw new Error(describe(got, await got.text()))
      const back = Buffer.from(await got.arrayBuffer())
      if (!back.equals(probe)) throw new Error("probe round-trip mismatch")
      await supabaseFetch(cfg, bucket, "kyc", name, "DELETE") // best-effort
      return { ok: true, ms: Date.now() - t0, detail: `supabase:${bucket}` }
    }
    const { writeFile: wF, unlink: uF, mkdir: mkD } = await import("node:fs/promises")
    const fsPath = await import("node:path")
    const dir = uploadRoot()
    await mkD(dir, { recursive: true }) // first-boot tolerance (no preDeployCommand on free)
    const probe = fsPath.join(dir, `.health-probe-${Date.now()}`)
    await wF(probe, "ok")
    await uF(probe)
    return { ok: true, ms: Date.now() - t0, detail: dir }
  } catch (err) {
    return {
      ok: false,
      ms: Date.now() - t0,
      detail: (err as Error).message,
    }
  }
}

// ---------------------------------------------------------------------------
// Signed URLs (KYC) — HMAC key derived from NEXTAUTH_SECRET with a domain
// label so the same secret never signs two different things.
// ---------------------------------------------------------------------------

function signingKey(): string {
  return createHmac("sha256", process.env.NEXTAUTH_SECRET ?? "dev-only-insecure-key")
    .update("upload-url-signing:v1")
    .digest("hex")
}

const SIGN_TTL_SEC = 600 // 10 minutes

export function signKycUrl(url: string, ttlSec = SIGN_TTL_SEC): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const sig = createHmac("sha256", signingKey()).update(`${url}:${exp}`).digest("hex")
  return `${url}?exp=${exp}&sig=${sig}`
}

export function verifyKycSignature(url: string, exp: string | null, sig: string | null): boolean {
  if (!exp || !sig) return false
  const expNum = Number(exp)
  if (!Number.isInteger(expNum) || expNum < Math.floor(Date.now() / 1000)) return false
  const expected = createHmac("sha256", signingKey()).update(`${url}:${exp}`).digest("hex")
  if (!/^[a-f0-9]{64}$/.test(sig)) return false
  const a = Buffer.from(expected, "hex")
  const b = Buffer.from(sig, "hex")
  return a.length === b.length && timingSafeEqual(a, b)
}

// ---------------------------------------------------------------------------
// Signed URLs (milestone photos) — same construction, different domain
// label, minted only by pages that already proved order membership.
// ---------------------------------------------------------------------------

function milestoneSigningKey(): string {
  return createHmac("sha256", process.env.NEXTAUTH_SECRET ?? "dev-only-insecure-key")
    .update("milestone-url-signing:v1")
    .digest("hex")
}

export function signMilestoneUrl(url: string, ttlSec = 1800): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const sig = createHmac("sha256", milestoneSigningKey()).update(`${url}:${exp}`).digest("hex")
  return `${url}?exp=${exp}&sig=${sig}`
}

export function verifyMilestoneSignature(url: string, exp: string | null, sig: string | null): boolean {
  if (!exp || !sig) return false
  const expNum = Number(exp)
  if (!Number.isInteger(expNum) || expNum < Math.floor(Date.now() / 1000)) return false
  const expected = createHmac("sha256", milestoneSigningKey()).update(`${url}:${exp}`).digest("hex")
  if (!/^[a-f0-9]{64}$/.test(sig)) return false
  const a = Buffer.from(expected, "hex")
  const b = Buffer.from(sig, "hex")
  return a.length === b.length && timingSafeEqual(a, b)
}

// ---------------------------------------------------------------------------
// Signed URLs (chat attachments) — same construction, "chat" domain label.
// Minted only after conversation membership was proven on the server; the
// files route re-verifies signature + session on every read (Step 11).
// ---------------------------------------------------------------------------

function chatSigningKey(): string {
  return createHmac("sha256", process.env.NEXTAUTH_SECRET ?? "dev-only-insecure-key")
    .update("chat-url-signing:v1")
    .digest("hex")
}

export function signChatUrl(url: string, ttlSec = 1800): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const sig = createHmac("sha256", chatSigningKey()).update(`${url}:${exp}`).digest("hex")
  return `${url}?exp=${exp}&sig=${sig}`
}

export function verifyChatSignature(url: string, exp: string | null, sig: string | null): boolean {
  if (!exp || !sig) return false
  const expNum = Number(exp)
  if (!Number.isInteger(expNum) || expNum < Math.floor(Date.now() / 1000)) return false
  const expected = createHmac("sha256", chatSigningKey()).update(`${url}:${exp}`).digest("hex")
  if (!/^[a-f0-9]{64}$/.test(sig)) return false
  const a = Buffer.from(expected, "hex")
  const b = Buffer.from(sig, "hex")
  return a.length === b.length && timingSafeEqual(a, b)
}

// ---------------------------------------------------------------------------
// Signed URLs (dispute evidence) — same construction, "dispute" domain
// label. Minted only by pages that proved dispute membership (a party or
// an admin); the files route re-verifies signature + session on every
// read. 30-minute TTL keeps leaked links short-lived (Step 14, D-075).
// ---------------------------------------------------------------------------

function disputeSigningKey(): string {
  return createHmac("sha256", process.env.NEXTAUTH_SECRET ?? "dev-only-insecure-key")
    .update("dispute-url-signing:v1")
    .digest("hex")
}

export function signDisputeUrl(url: string, ttlSec = 1800): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec
  const sig = createHmac("sha256", disputeSigningKey()).update(`${url}:${exp}`).digest("hex")
  return `${url}?exp=${exp}&sig=${sig}`
}

export function verifyDisputeSignature(url: string, exp: string | null, sig: string | null): boolean {
  if (!exp || !sig) return false
  const expNum = Number(exp)
  if (!Number.isInteger(expNum) || expNum < Math.floor(Date.now() / 1000)) return false
  const expected = createHmac("sha256", disputeSigningKey()).update(`${url}:${exp}`).digest("hex")
  if (!/^[a-f0-9]{64}$/.test(sig)) return false
  const a = Buffer.from(expected, "hex")
  const b = Buffer.from(sig, "hex")
  return a.length === b.length && timingSafeEqual(a, b)
}

export const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
}
