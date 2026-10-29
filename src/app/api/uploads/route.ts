/**
 * POST /api/uploads — authenticated file upload (Step 5).
 *
 * Spec Section 13: rate-limit uploads; RBAC on every mutation; content
 * moderation hygiene (magic-byte sniffing, size caps). Portfolio images
 * are public content; KYC documents land in the private store.
 *
 * multipart/form-data:
 *   file  — the binary
 *   kind  — "portfolio" | "listing" | "kyc" | "milestone" | "chat" | "review" | "dispute"
 *
 * milestone uploads (Step 10) additionally require the TAILOR role —
 * they are order progress photos; the milestone action re-verifies
 * ownership before any row references them.
 *
 * chat uploads (Step 11) are available to any signed-in user; the send
 * action re-verifies conversation membership before a Message row
 * references them.
 *
 * review uploads (Step 12) are available to any signed-in user; the
 * submit action re-verifies COMPLETED-order ownership before a Review
 * row references them.
 *
 * dispute uploads (Step 14) are available to any signed-in user; the
 * open/message actions re-verify dispute membership before a row
 * references them.
 *
 * request uploads (custom-request board, D-112) are available to any
 * signed-in user; the create/edit actions re-verify brief ownership
 * before a CustomRequest row references them.
 */
import { NextResponse } from "next/server"

import { db } from "@/lib/db"
import { clientIp, rateLimit } from "@/lib/rate-limit"
import { getCurrentUser, hasRole } from "@/lib/rbac"
import {
  ALLOWED_MIME,
  MAX_UPLOAD_BYTES,
  saveBuffer,
  sniffMime,
  type UploadKind,
} from "@/lib/storage"

const KINDS: UploadKind[] = ["portfolio", "listing", "kyc", "milestone", "chat", "review", "dispute", "request"]

export async function POST(request: Request) {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 })
  }

  const ip = clientIp(request.headers)
  const perUser = rateLimit(`upload:user:${user.id}`, 20, 10 * 60_000)
  const perIp = rateLimit(`upload:ip:${ip}`, 40, 10 * 60_000)
  const limited = [perUser, perIp].find((r) => !r.ok)
  if (limited && !limited.ok) {
    return NextResponse.json(
      { error: `Too many uploads. Try again in ${limited.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSec) } },
    )
  }

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return NextResponse.json({ error: "Expected multipart form data." }, { status: 400 })
  }

  const kind = String(form.get("kind") ?? "")
  if (!KINDS.includes(kind as UploadKind)) {
    return NextResponse.json({ error: "Unknown upload kind." }, { status: 400 })
  }
  if (kind === "milestone" && !hasRole(user, "TAILOR")) {
    return NextResponse.json({ error: "Only tailors can upload progress photos." }, { status: 403 })
  }

  const file = form.get("file")
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file received." }, { status: 400 })
  }
  if (file.size === 0) {
    return NextResponse.json({ error: "That file is empty." }, { status: 400 })
  }
  if (file.size > MAX_UPLOAD_BYTES[kind as UploadKind]) {
    const mb = Math.round(MAX_UPLOAD_BYTES[kind as UploadKind] / 1024 / 1024)
    return NextResponse.json({ error: `Files must be under ${mb}MB.` }, { status: 413 })
  }

  const buffer = Buffer.from(await file.arrayBuffer())
  const mime = sniffMime(buffer)
  if (!mime || !ALLOWED_MIME[kind as UploadKind].includes(mime)) {
    return NextResponse.json(
      {
        error:
          kind === "kyc"
            ? "Unsupported file. Upload a clear photo (JPG, PNG, WebP) or a PDF document."
            : "Unsupported file. Photos must be JPG, PNG or WebP.",
      },
      { status: 415 },
    )
  }

  const stored = await saveBuffer(kind as UploadKind, buffer, mime)

  await db.auditLog.create({
    data: {
      actorId: user.id,
      action: `upload.${kind}`,
      target: stored.url,
      meta: { mime, bytes: stored.bytes },
    },
  })

  return NextResponse.json({ ok: true, url: stored.url, mime, bytes: stored.bytes })
}
