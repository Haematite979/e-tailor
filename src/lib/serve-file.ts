/**
 * Shared responder for PUBLIC uploaded assets (portfolio + listing photos).
 *
 * Spec Section 2: portfolio and service photos live in the public bucket.
 * Names are server-generated 32-hex + extension, so this is a plain
 * immutable asset read. Content types are fixed by extension — a file can
 * never be served as text/html, and SVGs are never accepted by the upload
 * layer, so no content-sniffing vector exists.
 */
import { NextResponse } from "next/server"

import { CONTENT_TYPE_BY_EXT, FILENAME_RE, readStored, type UploadKind } from "@/lib/storage"

const PUBLIC_KINDS: readonly UploadKind[] = ["portfolio", "listing", "review", "request"]

export async function servePublicFile(
  kind: UploadKind,
  name: string,
): Promise<NextResponse> {
  if (!PUBLIC_KINDS.includes(kind) || !FILENAME_RE.test(name)) {
    return new NextResponse("Not found", { status: 404 })
  }
  const buffer = await readStored(kind, name)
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
