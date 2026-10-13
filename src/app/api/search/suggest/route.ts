/**
 * GET /api/search/suggest?q=… — autosuggest for the search bar (Step 7,
 * spec 11: "autosuggest dropdown with instant keyboard navigation").
 *
 * Anonymous + cached at the edge of the rate limit window; spec 13 says
 * to rate limit search, so 30 requests/min/IP covers typing bursts.
 */
import { NextResponse } from "next/server"

import { clientIp, rateLimit } from "@/lib/rate-limit"
import { suggest } from "@/lib/search"

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? ""
  if (q.length < 2 || q.length > 100) {
    return NextResponse.json({ suggestions: [] })
  }

  const ip = clientIp(request.headers)
  const limited = rateLimit(`suggest:${ip}`, 30, 60_000)
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many searches. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSec) } },
    )
  }

  const suggestions = await suggest(q)
  return NextResponse.json({ suggestions })
}
