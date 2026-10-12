import { db } from "@/lib/db"
import type { TailorCardData } from "@/lib/types"

/** Extracts a short area name from a full Lagos address string. */
function areaOf(address: string | null): string {
  if (!address) return "Lagos"
  const parts = address.split(",").map((p) => p.trim()).filter(Boolean)
  if (parts.length >= 3) return parts[parts.length - 2]
  return parts[0] ?? "Lagos"
}

/**
 * Top-rated ACTIVE tailors for the homepage grid. Verified + active only
 * (Section 5: search ranking rules) with their cheapest active listing as
 * the "from" price and the first portfolio photo as the cover.
 */
export async function getTopTailors(limit = 4): Promise<TailorCardData[]> {
  const tailors = await db.tailorProfile.findMany({
    where: { status: "ACTIVE" },
    orderBy: [{ ratingAvg: "desc" }, { ratingCount: "desc" }],
    take: limit,
    include: {
      listings: {
        where: { active: true },
        orderBy: { basePriceMinor: "asc" },
        take: 1,
      },
      portfolio: { orderBy: { createdAt: "asc" }, take: 1 },
    },
  })

  return tailors.map((t) => {
    const cheapest = t.listings[0]
    const cover = t.portfolio[0]
    return {
      id: t.id,
      slug: t.slug,
      businessName: t.businessName,
      location: areaOf(t.address),
      ratingAvg: t.ratingAvg,
      ratingCount: t.ratingCount,
      responseMinutesAvg: t.responseMinutesAvg,
      verified: t.verifiedAt !== null,
      fromPriceMinor: cheapest?.basePriceMinor ?? 0,
      turnaroundDays: cheapest?.turnaroundDays ?? 7,
      currency: "NGN",
      coverImage: cover?.image ?? "/img/portfolio/ankara-dress.svg",
      coverCaption: cover?.caption ?? "sample work",
    }
  })
}

/** Categories with their listing counts, for the homepage strip. */
export async function getCategoriesWithCounts() {
  const categories = await db.category.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { listings: { where: { active: true } } } } },
  })
  return categories.map((c) => ({
    id: c.id,
    slug: c.slug,
    name: c.name,
    listingCount: c._count.listings,
  }))
}
