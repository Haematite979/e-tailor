/**
 * URL ↔ search-query codec (Step 7). One source of truth so /search,
 * the mobile drawer's preview count, and the filter panel never
 * disagree about what the URL means.
 *
 * URL shape (all optional):
 *   q            — keyword
 *   cat          — category slug
 *   pmin / pmax  — price range, whole naira
 *   rating       — minimum rating (3 | 4 | 4.5)
 *   lat / lng / loc — "near" point + human label (area picker or
 *                     browser geolocation)
 *   km           — max distance
 *   days         — max turnaround days
 *   verified=1   — verified only
 *   avail=0      — opt OUT of "has live services" (default on)
 *   sort         — relevance | rating | price | nearest | fastest
 *   show         — how many results to render (load-more grows it)
 */
import type { SearchQuery, SearchSort } from "@/lib/search"

const SORTS: SearchSort[] = ["relevance", "rating", "price", "nearest", "fastest"]

function num(v: string | null | undefined): number | undefined {
  if (v === null || v === undefined || v === "") return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

export type ParsedUrlQuery = SearchQuery & {
  nearLabel: string | null
  show: number
}

export function parseSearchQuery(params: URLSearchParams | Record<string, string | undefined>): ParsedUrlQuery {
  const get = (k: string): string | null =>
    params instanceof URLSearchParams ? params.get(k) : (params[k] ?? null)

  const lat = num(get("lat"))
  const lng = num(get("lng"))
  const sortRaw = get("sort") as SearchSort | null

  return {
    q: get("q")?.slice(0, 100) || undefined,
    categorySlug: get("cat")?.slice(0, 64) || undefined,
    minPriceNaira: num(get("pmin")),
    maxPriceNaira: num(get("pmax")),
    minRating: num(get("rating")),
    near:
      lat !== undefined && lng !== undefined
        ? {
            lat: Math.max(-90, Math.min(90, lat)),
            lng: Math.max(-180, Math.min(180, lng)),
          }
        : undefined,
    maxKm: num(get("km")),
    maxTurnaroundDays: num(get("days")),
    verifiedOnly: get("verified") === "1",
    availableOnly: get("avail") !== "0",
    sort: sortRaw && SORTS.includes(sortRaw) ? sortRaw : undefined,
    nearLabel: get("loc")?.slice(0, 120) || null,
    show: Math.min(Math.max(num(get("show")) ?? 12, 1), 48),
  }
}

/** Builds a /search URL from filter values (client-side navigation). */
export function buildSearchUrl(
  state: Partial<{
    q: string
    cat: string
    pmin: string
    pmax: string
    rating: string
    lat: string
    lng: string
    loc: string
    km: string
    days: string
    verified: boolean
    avail: boolean
    sort: string
    show: number
  }>,
): string {
  const p = new URLSearchParams()
  const set = (k: string, v: string | undefined) => {
    if (v !== undefined && v !== "") p.set(k, v)
  }
  set("q", state.q)
  set("cat", state.cat)
  set("pmin", state.pmin)
  set("pmax", state.pmax)
  set("rating", state.rating)
  set("lat", state.lat)
  set("lng", state.lng)
  set("loc", state.loc)
  set("km", state.km)
  set("days", state.days)
  if (state.verified) p.set("verified", "1")
  if (state.avail === false) p.set("avail", "0")
  if (state.sort && state.sort !== "relevance") p.set("sort", state.sort)
  if (state.show && state.show > 12) p.set("show", String(state.show))
  const qs = p.toString()
  return qs ? `/search?${qs}` : "/search"
}
