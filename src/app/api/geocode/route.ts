/**
 * GET /api/geocode?q=… — address search → map pin (Step 5).
 *
 * Proxies Nominatim (OpenStreetMap) so the browser never talks to a
 * third party directly (no CORS, no client-side leakage). Nominatim's
 * usage policy asks for ≤1 req/s and a identifying User-Agent — we rate
 * limit per IP and cache results for an hour.
 *
 * Map pin selection works without this endpoint (click the map), so a
 * Nominatim outage degrades gracefully.
 */
import { NextResponse } from "next/server"

import { clientIp, rateLimit } from "@/lib/rate-limit"

const CACHE = new Map<string, { at: number; body: unknown }>()
const CACHE_TTL_MS = 60 * 60_000

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? ""
  if (q.length < 3 || q.length > 200) {
    return NextResponse.json({ results: [] })
  }

  const ip = clientIp(request.headers)
  const limited = rateLimit(`geocode:${ip}`, 10, 60_000)
  if (!limited.ok) {
    return NextResponse.json(
      { error: "Too many searches. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSec) } },
    )
  }

  const key = q.toLowerCase()
  const cached = CACHE.get(key)
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return NextResponse.json(cached.body)
  }

  try {
    const url = new URL("https://nominatim.openstreetmap.org/search")
    url.searchParams.set("format", "jsonv2")
    url.searchParams.set("q", q)
    url.searchParams.set("countrycodes", "ng")
    url.searchParams.set("limit", "5")

    const res = await fetch(url, {
      headers: { "User-Agent": "E-Tailor-onboarding/1.0 (contact: dev@etailor.local)" },
      signal: AbortSignal.timeout(6000),
    })
    if (!res.ok) throw new Error(`nominatim ${res.status}`)

    const raw = (await res.json()) as {
      lat: string
      lon: string
      display_name: string
      type?: string
    }[]
    const body = {
      results: raw.map((r) => ({
        lat: Number(r.lat),
        lng: Number(r.lon),
        label: r.display_name,
      })),
    }
    CACHE.set(key, { at: Date.now(), body })
    return NextResponse.json(body)
  } catch {
    return NextResponse.json(
      { results: [], error: "Address search is unavailable — drop the pin manually." },
      { status: 200 },
    )
  }
}
