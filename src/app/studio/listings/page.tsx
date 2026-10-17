import type { Metadata } from "next"

import { ListingManager, type ManagedListing } from "@/components/listings/listing-manager"
import { db } from "@/lib/db"
import { fromPriceMinor } from "@/lib/listings"
import { requireUser } from "@/lib/rbac"

export const metadata: Metadata = { title: "My services — Studio" }

/**
 * /studio/listings — the tailor's service manager (spec Section 2).
 * Requires the TAILOR role; users without a studio profile are pointed at
 * onboarding instead of seeing an empty dead end.
 */
export default async function StudioListingsPage() {
  const user = await requireUser("/studio/listings")

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true, status: true },
  })

  if (!tailor || !user.roles.includes("TAILOR")) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col items-center gap-3 px-4 py-16 text-center sm:px-6">
        <h1 className="font-display text-h3">Set up your studio first</h1>
        <p className="text-body text-muted-foreground">
          Services belong to a studio. Finish the onboarding wizard — profile,
          portfolio and verification — and your listings live here.
        </p>
        <a
          href="/studio/onboarding"
          className="text-small font-medium text-accent-text underline underline-offset-4"
        >
          Go to onboarding →
        </a>
      </div>
    )
  }

  const rows = await db.listing.findMany({
    where: { tailorId: tailor.id },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      slug: true,
      title: true,
      active: true,
      updatedAt: true,
      turnaroundDays: true,
      basePriceMinor: true,
      media: true,
      category: { select: { name: true } },
      packages: { select: { priceMinor: true } },
    },
  })

  const listings: ManagedListing[] = rows.map((row) => {
    const media = Array.isArray(row.media) ? (row.media as string[]) : []
    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      categoryName: row.category.name,
      active: row.active,
      fromPriceMinor: fromPriceMinor(row.basePriceMinor, row.packages),
      turnaroundDays: row.turnaroundDays,
      coverImage: media[0] ?? null,
      photoCount: media.length,
      updatedAt: row.updatedAt.toISOString(),
    }
  })

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-10 sm:px-6">
      <ListingManager listings={listings} studioActive={tailor.status === "ACTIVE"} />
    </div>
  )
}
