/**
 * GET /api/search/preview-count?<filters> — live result count for the
 * mobile filter drawer's sticky "Show N results" action (spec 11).
 *
 * Runs the same engine as /search with limit 1 (we only need the total),
 * rate-limited alongside the other search endpoints.
 */
import { NextResponse } from "next/server"

import { clientIp, rateLimit } from "@/lib/rate-limit"
import { searchTailors, type SearchQuery } from "@/lib/search"
import { parseSearchQuery } from "@/lib/search-params"

export async function GET(request: Request) {
  const ip = clientIp(request.headers)
  const limited = rateLimit(`preview:${ip}`, 30, 60_000)
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many requests. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSec) } },
    )
  }

  const url = new URL(request.url)
  const query: SearchQuery = parseSearchQuery(url.searchParams)
  const result = await searchTailors({ ...query, limit: 1 })
  return NextResponse.json({ total: result.total })
}
