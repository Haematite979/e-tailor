/**
 * GET /api/files/listing/[name] — public service photo (Step 6).
 * Same immutable-asset semantics as portfolio photos (see lib/serve-file).
 */
import { servePublicFile } from "@/lib/serve-file"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params
  return servePublicFile("listing", name)
}
