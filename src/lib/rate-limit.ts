/**
 * In-memory fixed-window rate limiter (Step 4, spec Section 13:
 * "rate limit OTP, login, search, chat, and uploads").
 *
 * Fine for the self-hosted single-instance SQLite deployment target
 * (D-001). If the app is ever scaled to multiple instances, swap the
 * Map for Redis — the API below stays the same.
 */

type Bucket = { count: number; resetAt: number }

const buckets = new Map<string, Bucket>()

// Occasional sweep so the map doesn't grow without bound.
let lastSweep = Date.now()
function sweep(now: number) {
  if (now - lastSweep < 60_000) return
  lastSweep = now
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key)
  }
}

export type RateLimitResult = { ok: true } | { ok: false; retryAfterSec: number }

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now()
  sweep(now)

  const bucket = buckets.get(key)
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return { ok: true }
  }
  if (bucket.count >= limit) {
    return { ok: false, retryAfterSec: Math.ceil((bucket.resetAt - now) / 1000) }
  }
  bucket.count += 1
  return { ok: true }
}

/** Client IP for rate-limit keys (best effort — first hop in x-forwarded-for). */
export function clientIp(headers: Headers): string {
  const fwd = headers.get("x-forwarded-for")
  return fwd?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown"
}
