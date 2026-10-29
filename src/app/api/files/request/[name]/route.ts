/**
 * GET /api/files/request/[name] — public request-board inspiration photo
 * (post-spec custom-request board, D-112).
 *
 * Brief photos are public per the board's semantics (every browsing tailor
 * sees the brief — same bucket treatment as portfolio). Response semantics
 * live in lib/serve-file (shared with portfolio/listing/review photos).
 */
import { servePublicFile } from "@/lib/serve-file"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params
  return servePublicFile("request", name)
}
