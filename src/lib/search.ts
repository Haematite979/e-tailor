/**
 * Discovery & search engine (Step 7, spec Sections 2 / 3.3 / 5 / 10).
 *
 * Search runs over ACTIVE tailors and their live listings. On the SQLite
 * deployment target (D-001) there is no Postgres FTS/trigram, so the
 * engine fetches the ACTIVE catalogue in one query and scores in JS:
 * trigram similarity gives typo tolerance ("ankra" → "ankara"), haversine
 * gives distance, and the blended sort follows spec Section 5
 * (relevance, distance, rating, on-time rate, response time, recency).
 * This stays fast into the low thousands of listings; the Postgres
 * graduation path is documented in DECISIONS.md (D-032).
 *
 * Visibility rules (spec 3.1 / 5): only ACTIVE tailors appear, and
 * approve-KYC is what grants ACTIVE + verifiedAt together, so every
 * result is verified by construction — the explicit verified filter is
 * still applied so the rule holds independently of the KYC flow.
 */
import { db } from "@/lib/db"
import { fromPriceMinor } from "@/lib/listings"
import type { TailorBadge } from "@/lib/types"

/* ------------------------------------------------------------------ */
/* Public types                                                        */
/* ------------------------------------------------------------------ */

export type SearchSort = "relevance" | "rating" | "price" | "nearest" | "fastest"

export type SearchQuery = {
  q?: string
  categorySlug?: string
  minPriceNaira?: number
  maxPriceNaira?: number
  minRating?: number
  near?: { lat: number; lng: number }
  maxKm?: number
  maxTurnaroundDays?: number
  verifiedOnly?: boolean
  availableOnly?: boolean
  sort?: SearchSort
  /** How many results to show (load-more grows this, see /search). */
  limit?: number
}

export type MatchedService = {
  slug: string
  title: string
  fromPriceMinor: number
  turnaroundDays: number
}

export type SearchHit = {
  id: string
  slug: string
  businessName: string
  location: string
  ratingAvg: number
  ratingCount: number
  responseMinutesAvg: number | null
  verified: boolean
  fromPriceMinor: number
  turnaroundDays: number
  currency: string
  coverImage: string
  coverCaption: string
  distanceKm: number | null
  badges: TailorBadge[]
  matched: MatchedService[]
}

export type SearchResult = {
  hits: SearchHit[]
  total: number
  showing: number
  hasMore: boolean
}

/* ------------------------------------------------------------------ */
/* Text scoring — trigram similarity with typo tolerance               */
/* ------------------------------------------------------------------ */

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim()

/** Multiset-free trigram set: "ab" → {"  a"," ab","ab "} padded form. */
function trigrams(s: string): Set<string> {
  const padded = `  ${s} `
  const set = new Set<string>()
  for (let i = 0; i + 3 <= padded.length; i++) set.add(padded.slice(i, i + 3))
  return set
}

/** Jaccard similarity over trigram sets, 0…1. Substring = exact 1. */
export function similarity(a: string, b: string): number {
  const x = norm(a)
  const y = norm(b)
  if (!x || !y) return 0
  if (x === y || y.includes(x) || x.includes(y)) return 1
  const A = trigrams(x)
  const B = trigrams(y)
  let shared = 0
  for (const g of A) if (B.has(g)) shared++
  return shared / (A.size + B.size - shared)
}

/**
 * Fuzzy score of a query against a (possibly multi-word) field.
 *
 * Two regimes, by query length:
 *  - ≤ 4 chars: substring containment against whole field and words —
 *    the spec's documented SQLite LIKE baseline (D-032). Trigram Jaccard
 *    is too noisy at this length: "ank" scores 0.33 against the word
 *    "and", which would return every tailor.
 *  - ≥ 5 chars: best of whole-string and per-word trigram similarity —
 *    "ankra" scores 0.33 against "ankara" and correctly nothing against
 *    unrelated words.
 */
export function fuzzyScore(query: string, field: string): number {
  const q = norm(query)
  if (!q) return 0
  const f = norm(field)
  if (q.length <= 4) {
    if (f.includes(q)) return 1
    for (const word of f.split(" ")) {
      if (word.length >= 3 && word.includes(q)) return 1
    }
    return 0
  }
  let best = similarity(q, f)
  for (const word of f.split(" ")) {
    if (word.length < 3) continue
    best = Math.max(best, similarity(q, word))
  }
  return best
}

/** Field weights for keyword relevance (name hits beat bio hits). */
const FIELD_WEIGHTS = { name: 3, service: 2, category: 1.5, bio: 0.75 } as const

/* ------------------------------------------------------------------ */
/* Geo                                                                 */
/* ------------------------------------------------------------------ */

/** Great-circle distance in km (spec 1: lat/lng + haversine). */
export function haversineKm(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
): number {
  const R = 6371
  const dLat = ((bLat - aLat) * Math.PI) / 180
  const dLng = ((bLng - aLng) * Math.PI) / 180
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) *
      Math.cos((bLat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

/* ------------------------------------------------------------------ */
/* Badges (spec 3.1)                                                   */
/* ------------------------------------------------------------------ */

export function tailorBadges(t: {
  ratingAvg: number
  ratingCount: number
  responseMinutesAvg: number | null
  verifiedAt: Date | null
  createdAt: Date
}): TailorBadge[] {
  const badges: TailorBadge[] = []
  if (t.verifiedAt) badges.push("VERIFIED")
  if (t.ratingAvg >= 4.5 && t.ratingCount >= 10) badges.push("TOP_RATED")
  if (t.responseMinutesAvg !== null && t.responseMinutesAvg <= 30) badges.push("FAST_RESPONDER")
  if (Date.now() - t.createdAt.getTime() < 30 * 24 * 3600 * 1000) badges.push("NEW")
  return badges
}

/* ------------------------------------------------------------------ */
/* Engine                                                              */
/* ------------------------------------------------------------------ */

/** Extracts a short area name from a full address ("Yaba, Lagos"). */
function areaOf(address: string | null): string {
  if (!address) return "Lagos"
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean)
  if (parts.length >= 3) return parts[parts.length - 2]
  return parts[0] ?? "Lagos"
}

type Candidate = Awaited<ReturnType<typeof fetchCandidates>>[number]

async function fetchCandidates() {
  return db.tailorProfile.findMany({
    where: { status: "ACTIVE" },
    select: {
      id: true,
      slug: true,
      businessName: true,
      bio: true,
      address: true,
      lat: true,
      lng: true,
      ratingAvg: true,
      ratingCount: true,
      responseMinutesAvg: true,
      onTimeRate: true,
      verifiedAt: true,
      createdAt: true,
      portfolio: { orderBy: { createdAt: "asc" }, take: 1, select: { image: true, caption: true } },
      listings: {
        where: { active: true },
        select: {
          slug: true,
          title: true,
          turnaroundDays: true,
          basePriceMinor: true,
          media: true,
          category: { select: { slug: true, name: true } },
          packages: { select: { priceMinor: true } },
        },
      },
    },
  })
}

/** Keyword scores of a candidate: raw best fuzzy score (for the match
 *  threshold) and the weighted score (for ranking). Weights must never
 *  push a weak match over the threshold — that's how “wedding” once
 *  matched a tailor at 0.125 name similarity ×3. */
function textScores(c: Candidate, query: string): { raw: number; weighted: number } {
  const q = norm(query)
  if (!q) return { raw: 0, weighted: 0 }
  let raw = 0
  let weighted = 0
  const consider = (field: string, weight: number) => {
    const s = fuzzyScore(q, field)
    if (s > raw) raw = s
    const w = s * weight
    if (w > weighted) weighted = w
  }
  consider(c.businessName, FIELD_WEIGHTS.name)
  const categoryNames = new Set(c.listings.map((l) => l.category.name))
  for (const name of categoryNames) consider(name, FIELD_WEIGHTS.category)
  for (const l of c.listings) consider(l.title, FIELD_WEIGHTS.service)
  consider(c.bio, FIELD_WEIGHTS.bio)
  return { raw, weighted }
}

/**
 * Blend for the relevance sort (spec 5: relevance, distance, rating,
 * on-time rate, response time, recency). Text dominates when the user
 * typed a query; quality signals break ties between similar matches.
 */
function blendScore(c: Candidate, text: { raw: number; weighted: number }, distanceKm: number | null): number {
  const rating = c.ratingCount > 0 ? c.ratingAvg / 5 : 0
  const onTime = c.onTimeRate ?? 0.9
  const response = c.responseMinutesAvg !== null
    ? Math.max(0, 1 - c.responseMinutesAvg / 120)
    : 0.4
  const ageDays = (Date.now() - c.createdAt.getTime()) / 86_400_000
  const recency = Math.max(0, 1 - ageDays / 365)
  const distance = distanceKm !== null ? Math.max(0, 1 - distanceKm / 50) : 0.25
  return (
    text.weighted * 4 +
    rating * 1.2 +
    onTime * 0.5 +
    response * 0.5 +
    recency * 0.3 +
    distance * 0.6
  )
}

export async function searchTailors(query: SearchQuery): Promise<SearchResult> {
  const candidates = await fetchCandidates()

  const q = query.q?.trim() ?? ""
  const near = query.near ?? null
  const limit = Math.min(Math.max(query.limit ?? 12, 1), 48)
  const minPriceMinor =
    query.minPriceNaira !== undefined ? Math.round(query.minPriceNaira * 100) : null
  const maxPriceMinor =
    query.maxPriceNaira !== undefined ? Math.round(query.maxPriceNaira * 100) : null

  // Annotate each candidate: per-listing "from" prices, keyword scores,
  // distance, and the listing set that survives the filters — the card
  // shows matched services so filtered results stay honest.
  const scored = candidates.map((c) => {
    const listings = c.listings.map((l) => {
      const price = fromPriceMinor(l.basePriceMinor, l.packages)
      return {
        slug: l.slug,
        title: l.title,
        fromPriceMinor: price,
        turnaroundDays: l.turnaroundDays,
        categorySlug: l.category.slug,
        categoryName: l.category.name,
        media: l.media as string[],
      }
    })
    const text = q ? textScores(c, q) : { raw: 0, weighted: 0 }
    const distanceKm =
      near && c.lat !== null && c.lng !== null
        ? haversineKm(near.lat, near.lng, c.lat, c.lng)
        : null
    return { c, listings, text, distanceKm }
  })

  // Filter (spec 2: category, price range, rating, distance, turnaround,
  // verified, availability). A query needs a minimum RAW fuzzy score to
  // count as a match — below 0.28 the trigram overlap is noise, not a
  // match (weights only affect ranking, never the threshold).
  const filtered = scored.filter(({ c, listings, text, distanceKm }) => {
    if (q && text.raw < 0.28) return false
    if (query.categorySlug && !listings.some((l) => l.categorySlug === query.categorySlug))
      return false
    if (minPriceMinor !== null && !listings.some((l) => l.fromPriceMinor >= minPriceMinor))
      return false
    if (maxPriceMinor !== null && !listings.some((l) => l.fromPriceMinor <= maxPriceMinor))
      return false
    if (query.minRating !== undefined && !(c.ratingCount > 0 && c.ratingAvg >= query.minRating))
      return false
    if (query.maxKm !== undefined) {
      if (distanceKm === null || distanceKm > query.maxKm) return false
    }
    if (
      query.maxTurnaroundDays !== undefined &&
      !listings.some((l) => l.turnaroundDays <= query.maxTurnaroundDays!)
    )
      return false
    if (query.verifiedOnly && c.verifiedAt === null) return false
    if (query.availableOnly && listings.length === 0) return false
    return true
  })

  // The services that survive the query/filters, best text match first.
  const matchedFor = (entry: (typeof filtered)[number]): MatchedService[] => {
    let ms = entry.listings.map((l) => ({
      slug: l.slug,
      title: l.title,
      fromPriceMinor: l.fromPriceMinor,
      turnaroundDays: l.turnaroundDays,
    }))
    if (minPriceMinor !== null)
      ms = ms.filter((l) => l.fromPriceMinor >= minPriceMinor!)
    if (maxPriceMinor !== null) ms = ms.filter((l) => l.fromPriceMinor <= maxPriceMinor!)
    if (query.maxTurnaroundDays !== undefined)
      ms = ms.filter((l) => l.turnaroundDays <= query.maxTurnaroundDays!)
    if (q) {
      ms = ms
        .map((l) => ({ l, s: fuzzyScore(q, l.title) }))
        .sort((a, b) => b.s - a.s)
        .filter((x) => x.s >= 0.28)
        .map((x) => x.l)
    }
    return ms.slice(0, 2)
  }

  // Sort (spec 3.3: relevance, rating, price, nearest, fastest).
  const sort = query.sort ?? (q ? "relevance" : "rating")
  const byPrice = (e: (typeof filtered)[number]) =>
    Math.min(...e.listings.map((l) => l.fromPriceMinor))
  const byFastest = (e: (typeof filtered)[number]) =>
    Math.min(...e.listings.map((l) => l.turnaroundDays))

  filtered.sort((a, b) => {
    switch (sort) {
      case "rating":
        return b.c.ratingAvg - a.c.ratingAvg || b.c.ratingCount - a.c.ratingCount
      case "price":
        return byPrice(a) - byPrice(b)
      case "fastest":
        return byFastest(a) - byFastest(b)
      case "nearest":
        // No location given → fall back to the blended default so the
        // control never produces a random-looking order.
        if (a.distanceKm === null && b.distanceKm === null)
          return blendScore(b.c, b.text, null) - blendScore(a.c, a.text, null)
        if (a.distanceKm === null) return 1
        if (b.distanceKm === null) return -1
        return a.distanceKm - b.distanceKm
      default:
        return blendScore(b.c, b.text, b.distanceKm) - blendScore(a.c, a.text, a.distanceKm)
    }
  })

  const showing = Math.min(limit, filtered.length)
  const hits: SearchHit[] = filtered.slice(0, showing).map((entry) => {
    const c = entry.c
    const cover = c.portfolio[0]
    const allPrices = entry.listings.map((l) => l.fromPriceMinor)
    return {
      id: c.id,
      slug: c.slug,
      businessName: c.businessName,
      location: areaOf(c.address),
      ratingAvg: c.ratingAvg,
      ratingCount: c.ratingCount,
      responseMinutesAvg: c.responseMinutesAvg,
      verified: c.verifiedAt !== null,
      fromPriceMinor: allPrices.length ? Math.min(...allPrices) : 0,
      turnaroundDays: entry.listings.length
        ? Math.min(...entry.listings.map((l) => l.turnaroundDays))
        : 7,
      currency: "NGN",
      coverImage: cover?.image ?? "/img/portfolio/ankara-dress.svg",
      coverCaption: cover?.caption ?? "sample work",
      distanceKm: entry.distanceKm !== null ? Math.round(entry.distanceKm * 10) / 10 : null,
      badges: tailorBadges({
        ratingAvg: c.ratingAvg,
        ratingCount: c.ratingCount,
        responseMinutesAvg: c.responseMinutesAvg,
        verifiedAt: c.verifiedAt,
        createdAt: c.createdAt,
      }),
      matched: matchedFor(entry),
    }
  })

  return { hits, total: filtered.length, showing, hasMore: showing < filtered.length }
}

/* ------------------------------------------------------------------ */
/* Autosuggest (spec 11: instant keyboard navigation)                  */
/* ------------------------------------------------------------------ */

export type Suggestion =
  | { kind: "tailor"; label: string; href: string; detail: string }
  | { kind: "service"; label: string; href: string; detail: string }
  | { kind: "category"; label: string; href: string; detail: string }

export async function suggest(query: string, limitPerGroup = 4): Promise<Suggestion[]> {
  const q = norm(query)
  if (q.length < 2) return []

  const [tailors, categories] = await Promise.all([
    db.tailorProfile.findMany({
      where: { status: "ACTIVE" },
      select: {
        slug: true,
        businessName: true,
        bio: true,
        listings: { where: { active: true }, select: { title: true, slug: true } },
      },
    }),
    db.category.findMany({ select: { slug: true, name: true } }),
  ])

  const out: { s: Suggestion; score: number }[] = []

  for (const t of tailors) {
    const s = fuzzyScore(q, t.businessName)
    if (s >= 0.3)
      out.push({
        s: {
          kind: "tailor",
          label: t.businessName,
          href: `/tailors/${t.slug}`,
          detail: "Tailor",
        },
        score: s,
      })
    for (const l of t.listings) {
      const ls = fuzzyScore(q, l.title)
      if (ls >= 0.34)
        out.push({
          s: {
            kind: "service",
            label: l.title,
            href: `/services/${l.slug}`,
            detail: `by ${t.businessName}`,
          },
          score: ls * 0.9,
        })
    }
  }
  for (const c of categories) {
    const s = fuzzyScore(q, c.name)
    if (s >= 0.3)
      out.push({
        s: {
          kind: "category",
          label: c.name,
          href: `/categories/${c.slug}`,
          detail: "Category",
        },
        score: s * 0.8,
      })
  }

  return out
    .sort((a, b) => b.score - a.score)
    .slice(0, limitPerGroup * 3)
    .map((x) => x.s)
}
