/**
 * GET /api/files/portfolio/[name] — public portfolio photo (Step 5).
 *
 * Portfolio content is public per spec Section 2 (public bucket + CDN).
 * Names are server-generated 32-hex + extension, so this is a plain
 * immutable asset read. Content types are fixed by extension — a file
 * can never be served as text/html, and SVGs are never accepted here.
 */
import { NextResponse } from "next/server"

import { CONTENT_TYPE_BY_EXT, FILENAME_RE, readStored } from "@/lib/storage"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params
  if (!FILENAME_RE.test(name)) {
    return new NextResponse("Not found", { status: 404 })
  }
  const buffer = await readStored("portfolio", name)
  if (!buffer) return new NextResponse("Not found", { status: 404 })

  const ext = name.split(".")[1]
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "Content-Type": CONTENT_TYPE_BY_EXT[ext],
      "Content-Length": String(buffer.byteLength),
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
