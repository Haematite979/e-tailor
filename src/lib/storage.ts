/**
 * File storage (Step 5).
 *
 * Spec Section 2 calls for S3-compatible storage: a public bucket for
 * portfolio photos and a PRIVATE bucket for KYC documents with
 * short-lived signed URLs and access logging. The launch target is a
 * self-hosted persistent disk (D-001), so the v1 provider writes to the
 * local filesystem behind the same shape an S3 provider would expose.
 * Swapping in S3 later means implementing `saveBuffer` + URL signing for
 * that backend only — call sites don't change (D-022).
 *
 * Layout (UPLOAD_DIR, default `<cwd>/uploads`, `/data/uploads` in prod):
 *   uploads/portfolio/<32-hex>.<ext>   — public content
 *   uploads/listing/<32-hex>.<ext>     — public content (service photos)
 *   uploads/kyc/<32-hex>.<ext>         — private, admin-only + signed URL
 *   uploads/milestone/<32-hex>.<ext>   — order-scoped, signed URL
 *   uploads/review/<32-hex>.<ext>      — public content (storefront reviews)
 *   uploads/dispute/<32-hex>.<ext>    — private, dispute parties + admin,
 *                                       signed URL (Step 14)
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
}

export const MAX_UPLOAD_BYTES: Record<UploadKind, number> = {
  portfolio: 8 * 1024 * 1024,
  listing: 8 * 1024 * 1024,
  kyc: 10 * 1024 * 1024,
  milestone: 8 * 1024 * 1024,
  chat: 8 * 1024 * 1024,
  review: 8 * 1024 * 1024,
  dispute: 8 * 1024 * 1024,
}

export function uploadRoot(): string {
  return process.env.UPLOAD_DIR
    ? path.resolve(process.env.UPLOAD_DIR)
    : path.join(process.cwd(), "uploads")
}

function kindDir(kind: UploadKind): string {
  return path.join(uploadRoot(), kind)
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
  const dir = kindDir(kind)
  await mkdir(dir, { recursive: true, mode: 0o755 })
  const name = `${randomBytes(16).toString("hex")}.${EXT_BY_MIME[mime]}`
  // Private docs: no group/other access (best effort on shared hosting).
  await writeFile(path.join(dir, name), buffer, { mode: kind === "kyc" ? 0o600 : 0o644 })
  return { name, url: `/api/files/${kind}/${name}`, mime, bytes: buffer.byteLength }
}

export async function readStored(kind: UploadKind, name: string): Promise<Buffer | null> {
  if (!FILENAME_RE.test(name)) return null // also blocks path traversal
  try {
    return await readFile(path.join(kindDir(kind), name))
  } catch {
    return null
  }
}

export async function deleteStored(kind: UploadKind, name: string): Promise<void> {
  if (!FILENAME_RE.test(name)) return
  try {
    await unlink(path.join(kindDir(kind), name))
  } catch {
    // already gone — fine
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
