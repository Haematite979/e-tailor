/**
 * GET /api/files/portfolio/[name] — public portfolio photo (Step 5).
 *
 * Portfolio content is public per spec Section 2 (public bucket + CDN).
 * Response semantics live in lib/serve-file (shared with listing photos).
 */
import { servePublicFile } from "@/lib/serve-file"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params
  return servePublicFile("portfolio", name)
}
