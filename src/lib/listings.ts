/**
 * Public catalogue data access (Step 6, spec Sections 2/3.2/3.3).
 *
 * These queries power the cached public pages (/tailors/[slug],
 * /services/[slug]). They are plain async functions — no cookies, no
 * session — so both routes stay static/ISR-eligible (spec Section 10:
 * "Cache listing and storefront pages (ISR) with on-demand revalidation
 * when tailors edit"). Mutations call revalidatePath from server actions.
 *
 * Visibility rule (spec 3.1): only ACTIVE tailors appear publicly, and a
 * service page needs listing.active on top of that. Everything else 404s —
 * including PENDING_REVIEW and SUSPENDED studios, and paused services.
 */
import { db } from "@/lib/db"
import type { FulfilmentMethod } from "@/lib/types"

/** "From" price: cheapest way to buy — base price or any package (D-028). */
export function fromPriceMinor(basePriceMinor: number, packages: { priceMinor: number }[]): number {
  return Math.min(basePriceMinor, ...packages.map((p) => p.priceMinor))
}

export type StorefrontListing = {
  id: string
  slug: string
  title: string
  categoryName: string
  categorySlug: string
  fromPriceMinor: number
  turnaroundDays: number
  coverImage: string | null
  hasPackages: boolean
  revisionsIncluded: number
}

export type StorefrontPortfolioItem = {
  id: string
  image: string
  beforeImage: string | null
  caption: string | null
}

export type StorefrontReview = {
  id: string
  rating: number
  fit: number
  quality: number
  communication: number
  timeliness: number
  body: string
  photos: string[]
  tailorReply: string | null
  createdAt: Date
  authorName: string | null
  orderNumber: string
}

export type StorefrontData = {
  id: string
  slug: string
  businessName: string
  bio: string
  address: string | null
  serviceRadiusKm: number | null
  lat: number | null
  lng: number | null
  ratingAvg: number
  ratingCount: number
  responseMinutesAvg: number | null
  onTimeRate: number | null
  verified: boolean
  workingHours: unknown
  categoryNames: string[]
  listings: StorefrontListing[]
  portfolio: StorefrontPortfolioItem[]
  /** Latest 10 approved reviews (Step 12) + the 5→1 histogram counts. */
  reviews: StorefrontReview[]
  ratingDistribution: { stars: number; count: number }[]
}

const listingSelect = {
  id: true,
  slug: true,
  title: true,
  turnaroundDays: true,
  revisionsIncluded: true,
  media: true,
  category: { select: { name: true, slug: true } },
  packages: { select: { priceMinor: true } },
} as const

type ListingRow = {
  id: string
  slug: string
  title: string
  turnaroundDays: number
  revisionsIncluded: number
  media: unknown
  basePriceMinor: number
  category: { name: string; slug: string }
  packages: { priceMinor: number }[]
}

function toStorefrontListing(row: ListingRow): StorefrontListing {
  const media = Array.isArray(row.media) ? (row.media as string[]) : []
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    categoryName: row.category.name,
    categorySlug: row.category.slug,
    fromPriceMinor: fromPriceMinor(row.basePriceMinor, row.packages),
    turnaroundDays: row.turnaroundDays,
    coverImage: media[0] ?? null,
    hasPackages: row.packages.length > 0,
    revisionsIncluded: row.revisionsIncluded,
  }
}

/** Full storefront payload, or null when the studio is not publicly visible. */
export async function getStorefront(slug: string): Promise<StorefrontData | null> {
  const tailor = await db.tailorProfile.findUnique({
    where: { slug },
    select: {
      id: true,
      slug: true,
      businessName: true,
      bio: true,
      address: true,
      serviceRadiusKm: true,
      lat: true,
      lng: true,
      ratingAvg: true,
      ratingCount: true,
      responseMinutesAvg: true,
      onTimeRate: true,
      verifiedAt: true,
      workingHours: true,
      status: true,
      categoryIds: true,
      listings: {
        where: { active: true },
        orderBy: { createdAt: "desc" },
        select: { ...listingSelect, basePriceMinor: true },
      },
      portfolio: {
        orderBy: { createdAt: "desc" },
        select: { id: true, image: true, beforeImage: true, caption: true },
      },
    },
  })

  if (!tailor || tailor.status !== "ACTIVE") return null

  const categories = tailor.categoryIds
    ? await db.category.findMany({
        where: { id: { in: tailor.categoryIds as string[] } },
        select: { name: true },
        orderBy: { name: "asc" },
      })
    : []

  // Reviews (Step 12): approved only, latest first, 10 on the page.
  const reviewRows = await db.review.findMany({
    where: { order: { tailorId: tailor.id }, approved: true },
    orderBy: { createdAt: "desc" },
    take: 10,
    select: {
      id: true,
      rating: true,
      fit: true,
      quality: true,
      communication: true,
      timeliness: true,
      body: true,
      photos: true,
      tailorReply: true,
      createdAt: true,
      order: { select: { number: true, customer: { select: { name: true } } } },
    },
  })
  const distributionRows = await db.review.groupBy({
    by: ["rating"],
    where: { order: { tailorId: tailor.id }, approved: true },
    _count: { rating: true },
  })
  const distMap = new Map(distributionRows.map((r) => [r.rating, r._count.rating]))

  return {
    id: tailor.id,
    slug: tailor.slug,
    businessName: tailor.businessName,
    bio: tailor.bio,
    address: tailor.address,
    serviceRadiusKm: tailor.serviceRadiusKm,
    lat: tailor.lat,
    lng: tailor.lng,
    ratingAvg: tailor.ratingAvg,
    ratingCount: tailor.ratingCount,
    responseMinutesAvg: tailor.responseMinutesAvg,
    onTimeRate: tailor.onTimeRate,
    verified: tailor.verifiedAt !== null,
    workingHours: tailor.workingHours,
    categoryNames: categories.map((c) => c.name),
    listings: tailor.listings.map(toStorefrontListing),
    portfolio: tailor.portfolio,
    reviews: reviewRows.map((r) => ({
      id: r.id,
      rating: r.rating,
      fit: r.fit,
      quality: r.quality,
      communication: r.communication,
      timeliness: r.timeliness,
      body: r.body,
      photos: Array.isArray(r.photos) ? (r.photos as string[]) : [],
      tailorReply: r.tailorReply,
      createdAt: r.createdAt,
      authorName: r.order.customer.name,
      orderNumber: r.order.number,
    })),
    ratingDistribution: [5, 4, 3, 2, 1].map((stars) => ({
      stars,
      count: distMap.get(stars) ?? 0,
    })),
  }
}

export type ServicePackage = {
  id: string
  name: string
  priceMinor: number
  turnaroundDays: number
  details: string
}

export type ServiceAddon = {
  id: string
  name: string
  priceMinor: number
}

export type ServiceData = {
  id: string
  slug: string
  title: string
  description: string
  basePriceMinor: number
  turnaroundDays: number
  revisionsIncluded: number
  media: string[]
  fulfilment: FulfilmentMethod[]
  packages: ServicePackage[]
  addons: ServiceAddon[]
  category: { name: string; slug: string }
  measurementFields: string[]
  tailor: {
    slug: string
    businessName: string
    ratingAvg: number
    ratingCount: number
    responseMinutesAvg: number | null
    address: string | null
    verified: boolean
    coverImage: string | null
  }
  /** Same-tailor suggestions shown under the order panel. */
  more: StorefrontListing[]
}

/** Public service page payload, or null when not visible (paused/hidden). */
export async function getServiceBySlug(slug: string): Promise<ServiceData | null> {
  const listing = await db.listing.findUnique({
    where: { slug },
    select: {
      id: true,
      slug: true,
      title: true,
      description: true,
      basePriceMinor: true,
      turnaroundDays: true,
      revisionsIncluded: true,
      media: true,
      fulfilment: true,
      active: true,
      category: {
        select: { name: true, slug: true, measurementFields: true },
      },
      packages: {
        orderBy: { priceMinor: "asc" },
        select: { id: true, name: true, priceMinor: true, turnaroundDays: true, details: true },
      },
      addons: {
        orderBy: { priceMinor: "asc" },
        select: { id: true, name: true, priceMinor: true },
      },
      tailor: {
        select: {
          slug: true,
          businessName: true,
          ratingAvg: true,
          ratingCount: true,
          responseMinutesAvg: true,
          address: true,
          verifiedAt: true,
          status: true,
          portfolio: {
            orderBy: { createdAt: "desc" },
            take: 1,
            select: { image: true },
          },
        },
      },
    },
  })

  if (!listing || !listing.active || listing.tailor.status !== "ACTIVE") return null

  const more = await db.listing.findMany({
    where: {
      tailor: { slug: listing.tailor.slug },
      active: true,
      slug: { not: slug },
    },
    orderBy: { createdAt: "desc" },
    take: 3,
    select: { ...listingSelect, basePriceMinor: true },
  })

  return {
    id: listing.id,
    slug: listing.slug,
    title: listing.title,
    description: listing.description,
    basePriceMinor: listing.basePriceMinor,
    turnaroundDays: listing.turnaroundDays,
    revisionsIncluded: listing.revisionsIncluded,
    media: Array.isArray(listing.media) ? (listing.media as string[]) : [],
    fulfilment: (Array.isArray(listing.fulfilment) ? listing.fulfilment : []) as FulfilmentMethod[],
    packages: listing.packages,
    addons: listing.addons,
    category: { name: listing.category.name, slug: listing.category.slug },
    measurementFields: Array.isArray(listing.category.measurementFields)
      ? (listing.category.measurementFields as string[])
      : [],
    tailor: {
      slug: listing.tailor.slug,
      businessName: listing.tailor.businessName,
      ratingAvg: listing.tailor.ratingAvg,
      ratingCount: listing.tailor.ratingCount,
      responseMinutesAvg: listing.tailor.responseMinutesAvg,
      address: listing.tailor.address,
      verified: listing.tailor.verifiedAt !== null,
      coverImage: listing.tailor.portfolio[0]?.image ?? null,
    },
    more: more.map(toStorefrontListing),
  }
}
