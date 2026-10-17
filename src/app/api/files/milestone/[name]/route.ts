/**
 * GET /api/files/milestone/[name] — order-scoped milestone photo (Step 10).
 *
 * Progress photos are shared only between one order's customer and tailor
 * (spec 3.5). The signature is minted server-side by the order workspace /
 * customer order page AFTER the membership check, so this route verifies:
 *  1. viewer must be signed in
 *  2. the URL must carry a valid, unexpired HMAC signature (30 min TTL)
 * Defense in depth: even a leaked <img> URL dies quickly and grants no
 * listing of other files (unguessable names, no directory reads).
 */
import { NextResponse } from "next/server"

import { getCurrentUser } from "@/lib/rbac"
import { CONTENT_TYPE_BY_EXT, FILENAME_RE, readStored, verifyMilestoneSignature } from "@/lib/storage"

export async function GET(
  request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params
  if (!FILENAME_RE.test(name)) {
    return new NextResponse("Not found", { status: 404 })
  }

  const user = await getCurrentUser()
  if (!user) {
    return new NextResponse("Forbidden", { status: 403 })
  }

  const url = `/api/files/milestone/${name}`
  const exp = new URL(request.url).searchParams.get("exp")
  const sig = new URL(request.url).searchParams.get("sig")
  if (!verifyMilestoneSignature(url, exp, sig)) {
    return new NextResponse("Link expired — reload the order page.", { status: 403 })
  }

  const buffer = await readStored("milestone", name)
  if (!buffer) return new NextResponse("Not found", { status: 404 })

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
