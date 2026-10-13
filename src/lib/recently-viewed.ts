/**
 * Recently viewed (spec 3.3) — client-side only, by design: it's a
 * browsing convenience, not account data, so it lives in localStorage
 * and needs no session, no DB writes and no ISR invalidation. Signed-in
 * users see it on any device only after browsing there; favourites are
 * the cross-device shortlist.
 */

export type RecentEntry = {
  kind: "tailor" | "service"
  slug: string
  title: string
  image: string
  priceMinor?: number
  at: number
}

const KEY = "et_recent_v1"
const MAX = 8

export function getRecent(): RecentEntry[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (e): e is RecentEntry =>
          e &&
          (e.kind === "tailor" || e.kind === "service") &&
          typeof e.slug === "string" &&
          typeof e.title === "string" &&
          typeof e.image === "string",
      )
      .slice(0, MAX)
  } catch {
    return []
  }
}

export function pushRecent(entry: Omit<RecentEntry, "at">): void {
  if (typeof window === "undefined") return
  try {
    const rest = getRecent().filter(
      (e) => !(e.kind === entry.kind && e.slug === entry.slug),
    )
    const next = [{ ...entry, at: Date.now() }, ...rest].slice(0, MAX)
    window.localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Private mode / quota — a browsing convenience may fail silently.
  }
}
