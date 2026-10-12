import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import { ListingWizard } from "@/components/listings/listing-wizard"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/rbac"

export const metadata: Metadata = { title: "Edit service — Studio" }

/**
 * /studio/listings/[id]/edit — the wizard prefilled. Ownership is enforced
 * by the WHERE clause (tailor.userId); anyone else's listing id 404s here
 * and every server action re-checks it independently (Section 13).
 */
export default async function EditListingPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const user = await requireUser(`/studio/listings/${id}/edit`)

  const listing = await db.listing.findFirst({
    where: { id, tailor: { userId: user.id } },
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
      categoryId: true,
      packages: {
        orderBy: { priceMinor: "asc" },
        select: { name: true, priceMinor: true, turnaroundDays: true, details: true },
      },
      addons: {
        orderBy: { priceMinor: "asc" },
        select: { name: true, priceMinor: true },
      },
      tailor: { select: { status: true, categoryIds: true } },
    },
  })
  if (!listing) notFound()

  const tailorCategories = Array.isArray(listing.tailor.categoryIds)
    ? (listing.tailor.categoryIds as string[])
    : []
  const categories = await db.category.findMany({
    // The listing's own category must always be selectable, even if the
    // studio's category list has moved on since it was created.
    where: tailorCategories.length
      ? { OR: [{ id: { in: tailorCategories } }, { id: listing.categoryId }] }
      : undefined,
    orderBy: { name: "asc" },
    select: { id: true, name: true, measurementFields: true },
  })

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
      <nav aria-label="Breadcrumb" className="mb-4 text-small text-muted-foreground">
        <Link href="/studio/listings" className="underline-offset-4 hover:underline">
          My services
        </Link>
        <span aria-hidden="true"> / </span>
        <span className="text-foreground">{listing.title}</span>
      </nav>
      <h1 className="mb-6 font-display text-h2">Edit service</h1>
      <ListingWizard
        categories={categories.map((c) => ({
          ...c,
          measurementFields: Array.isArray(c.measurementFields)
            ? (c.measurementFields as string[])
            : [],
        }))}
        studioActive={listing.tailor.status === "ACTIVE"}
        initial={{
          id: listing.id,
          slug: listing.slug,
          title: listing.title,
          categoryId: listing.categoryId,
          description: listing.description,
          basePriceMinor: listing.basePriceMinor,
          turnaroundDays: listing.turnaroundDays,
          revisionsIncluded: listing.revisionsIncluded,
          media: Array.isArray(listing.media) ? (listing.media as string[]) : [],
          packages: listing.packages,
          addons: listing.addons,
          fulfilment: Array.isArray(listing.fulfilment) ? (listing.fulfilment as string[]) : [],
          active: listing.active,
        }}
      />
    </div>
  )
}
