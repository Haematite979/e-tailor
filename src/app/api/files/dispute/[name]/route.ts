/**
 * GET /api/files/dispute/[name] — dispute evidence photo (Step 14, D-075).
 *
 * Private chat-mode semantics: readable only while carrying a valid,
 * unexpired HMAC signature (30 min TTL) minted by a page that proved the
 * viewer is a dispute party or an admin. The signature is re-verified on
 * every read; unguessable 32-hex filenames + FILENAME_RE (no directory
 * reads) round it off. Cache-Control: private, no-store — evidence must
 * never linger in shared caches.
 */
import { NextResponse } from "next/server"

import { getCurrentUser } from "@/lib/rbac"
import { CONTENT_TYPE_BY_EXT, FILENAME_RE, readStored, verifyDisputeSignature } from "@/lib/storage"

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

  const url = `/api/files/dispute/${name}`
  const exp = new URL(request.url).searchParams.get("exp")
  const sig = new URL(request.url).searchParams.get("sig")
  if (!verifyDisputeSignature(url, exp, sig)) {
    return new NextResponse("Link expired — reload the order page.", { status: 403 })
  }

  const buffer = await readStored("dispute", name)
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
