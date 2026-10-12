/**
 * GET /api/files/kyc/[name] — PRIVATE KYC document (Step 5).
 *
 * Spec Section 13: "KYC documents in a private bucket with short-lived
 * signed URLs and access logging." Defense in depth on this route:
 *  1. viewer must be a signed-in ADMIN (the reviewing role)
 *  2. the URL must carry a valid, unexpired HMAC signature
 *  3. every access is written to the audit log
 * Local-disk v1 of the S3 pattern (D-022).
 */
import { NextResponse } from "next/server"

import { db } from "@/lib/db"
import { getCurrentUser, hasRole } from "@/lib/rbac"
import { CONTENT_TYPE_BY_EXT, FILENAME_RE, readStored, verifyKycSignature } from "@/lib/storage"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params
  if (!FILENAME_RE.test(name)) {
    return new NextResponse("Not found", { status: 404 })
  }

  const user = await getCurrentUser()
  if (!user || !hasRole(user, "ADMIN")) {
    return new NextResponse("Forbidden", { status: 403 })
  }

  const url = `/api/files/kyc/${name}`
  const exp = new URL(request.url).searchParams.get("exp")
  const sig = new URL(request.url).searchParams.get("sig")
  if (!verifyKycSignature(url, exp, sig)) {
    return new NextResponse("Link expired — reload the review page.", { status: 403 })
  }

  const buffer = await readStored("kyc", name)
  if (!buffer) return new NextResponse("Not found", { status: 404 })

  await db.auditLog.create({
    data: {
      actorId: user.id,
      action: "kyc.view",
      target: url,
      meta: { exp },
    },
  })

  const ext = name.split(".")[1]
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": CONTENT_TYPE_BY_EXT[ext],
      "Content-Length": String(buffer.byteLength),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
