/**
 * POST /api/auth/otp/request — issue a phone OTP.
 *
 * Protections (spec Section 13):
 * - zod-validated, normalized NG phone
 * - origin check (same-host) against cross-site form posts
 * - rate limits: 1 per phone / 60s, 5 per phone / hour, 10 per IP / hour
 * - single active code per phone; codes stored hashed, 10-minute expiry
 *
 * In dev delivery mode the code is returned so the UI can display it
 * (clearly marked). Real providers never return it.
 */
import { NextResponse } from "next/server"
import { z } from "zod"

import { issueOtp, OTP_TTL_SEC } from "@/lib/otp"
import { normalizeNgPhone } from "@/lib/phone"
import { clientIp, rateLimit } from "@/lib/rate-limit"
import { getSmsProvider, isDevDelivery } from "@/lib/sms"

const bodySchema = z.object({ phone: z.string().min(7).max(20) })

/**
 * Browser-CSRF origin check.
 *
 * A POST from another site carries that site's `Origin`; we reject it
 * unless it provably refers to *this* deployment. Behind proxies the
 * `host` header is rewritten, so an origin is trusted when it matches:
 *  - the direct `host` header (localhost / direct access)
 *  - `x-forwarded-host` (standard reverse proxy, e.g. Caddy in production)
 *  - the `NEXTAUTH_URL` host (the canonical public origin)
 *  - the preview gateway's `abc` header — the exact public subdomain the
 *    current session is served under. Exact-label match only: a page
 *    hosted on a *different* preview subdomain cannot match it.
 *  - `preview-<x-session-id>.…` (same, derived from the session header)
 *  - optional `ALLOWED_ORIGIN_HOSTS` env list (comma-separated, supports
 *    `*.suffix` wildcards) for ops flexibility
 *
 * Cross-site browser requests cannot forge these headers (custom headers
 * require a CORS preflight we never grant; form posts cannot set them),
 * so the CSRF guarantee holds. The heavier defenses — rate limits,
 * hashed single-use codes with attempt caps — are unchanged.
 */
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin")
  if (!origin) return true // non-browser clients / same-origin form posts

  let originHost: string
  try {
    originHost = new URL(origin).host.toLowerCase()
  } catch {
    return false
  }
  const originNoPort = originHost.replace(/:\d+$/, "")

  const candidates: string[] = []
  const addCandidate = (value: string | null | undefined) => {
    if (!value) return
    for (const part of value.split(",")) {
      const host = part.trim().toLowerCase()
      if (host) candidates.push(host)
    }
  }
  addCandidate(request.headers.get("host"))
  addCandidate(request.headers.get("x-forwarded-host"))
  try {
    if (process.env.NEXTAUTH_URL) addCandidate(new URL(process.env.NEXTAUTH_URL).host)
  } catch {
    // malformed NEXTAUTH_URL — ignore
  }
  addCandidate(process.env.ALLOWED_ORIGIN_HOSTS)

  // Preview gateway: exact public subdomain for this session.
  const previewSubdomain = request.headers.get("abc")?.trim().toLowerCase()
  const sessionId = request.headers.get("x-session-id")?.trim().toLowerCase()

  for (const candidate of candidates) {
    if (candidate === originHost || candidate === originNoPort) return true
    if (candidate.startsWith("*.") && originNoPort.endsWith(candidate.slice(1))) {
      // "*.suffix" matches any single subdomain of suffix
      const rest = originNoPort.slice(0, -candidate.length + 1)
      if (rest && !rest.endsWith(".")) return true
    }
  }
  if (previewSubdomain && originHost.startsWith(`${previewSubdomain}.`)) return true
  if (sessionId && originHost.startsWith(`preview-${sessionId}.`)) return true
  return false
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: "Bad origin" }, { status: 403 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  const parsed = bodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a valid phone number." }, { status: 400 })
  }

  const phone = normalizeNgPhone(parsed.data.phone)
  if (!phone) {
    return NextResponse.json(
      { error: "That doesn't look like a Nigerian mobile number. Try 0801 234 5678." },
      { status: 400 },
    )
  }

  const ip = clientIp(request.headers)
  const perMinute = rateLimit(`otp:phone:1m:${phone}`, 1, 60_000)
  const perHourPhone = rateLimit(`otp:phone:1h:${phone}`, 5, 3_600_000)
  const perHourIp = rateLimit(`otp:ip:1h:${ip}`, 10, 3_600_000)
  const limited = [perMinute, perHourPhone, perHourIp].find((r) => !r.ok)
  if (limited && !limited.ok) {
    return NextResponse.json(
      { error: `Too many code requests. Try again in ${limited.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSec) } },
    )
  }

  const code = await issueOtp(phone)

  // Delivery failures (provider down, wallet drained, key revoked) must not
  // surface as a raw 500 — log the server-side detail, give the user a
  // retryable message. Rate limits above still protect the spend.
  let devCode: string | undefined
  try {
    ;({ devCode } = await getSmsProvider().deliverOtp(phone, code))
  } catch (err) {
    console.error("[otp/request] SMS delivery failed:", err)
    return NextResponse.json(
      { error: "We couldn't send the SMS just now. Wait a moment and try again." },
      { status: 502 },
    )
  }

  return NextResponse.json({
    ok: true,
    expiresInSec: OTP_TTL_SEC,
    devCode: isDevDelivery() ? devCode : undefined,
  })
}
