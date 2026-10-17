/**
 * GET /api/files/chat/[name] — conversation-scoped chat photo (Step 11).
 *
 * Chat attachments are readable only by the conversation's two members.
 * Membership is proven server-side when the page renders (it mints the
 * signature); this route re-verifies on every read:
 *  1. viewer must be signed in
 *  2. the URL must carry a valid, unexpired HMAC signature (30 min TTL)
 * Unguessable filenames + no directory reads (FILENAME_RE) round it off.
 */
import { NextResponse } from "next/server"

import { getCurrentUser } from "@/lib/rbac"
import { CONTENT_TYPE_BY_EXT, FILENAME_RE, readStored, verifyChatSignature } from "@/lib/storage"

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

  const url = `/api/files/chat/${name}`
  const exp = new URL(request.url).searchParams.get("exp")
  const sig = new URL(request.url).searchParams.get("sig")
  if (!verifyChatSignature(url, exp, sig)) {
    return new NextResponse("Link expired — reload the conversation.", { status: 403 })
  }

  const buffer = await readStored("chat", name)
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
