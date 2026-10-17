/**
 * GET /api/files/review/[name] — public review photo (Step 12, spec 3.8).
 *
 * Review photos render on the public storefront next to the review they
 * belong to, so they carry public-bucket semantics (same as portfolio
 * photos): immutable server-generated names, fixed content types, no
 * signing. Uploads are auth-gated at /api/uploads; the submit action
 * re-verifies order ownership before a Review row references a file.
 */
import { servePublicFile } from "@/lib/serve-file"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params
  return servePublicFile("review", name)
}
