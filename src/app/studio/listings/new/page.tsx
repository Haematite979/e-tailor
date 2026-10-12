import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"

import { ListingWizard } from "@/components/listings/listing-wizard"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/rbac"

export const metadata: Metadata = { title: "New service — Studio" }

/**
 * /studio/listings/new — the create wizard. The row is only created when
 * step 1 is saved (inactive draft); until then nothing is persisted.
 */
export default async function NewListingPage() {
  const user = await requireUser("/studio/listings/new")

  if (!user.roles.includes("TAILOR")) redirect("/studio/onboarding")
  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true, status: true, categoryIds: true },
  })
  if (!tailor) redirect("/studio/onboarding")

  // Listing categories stay within the studio's declared categories when
  // they exist (D-029); otherwise any category is allowed.
  const tailorCategories = Array.isArray(tailor.categoryIds)
    ? (tailor.categoryIds as string[])
    : []
  const categories = await db.category.findMany({
    where: tailorCategories.length ? { id: { in: tailorCategories } } : undefined,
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
        <span className="text-foreground">New service</span>
      </nav>
      <h1 className="mb-6 font-display text-h2">New service</h1>
      <ListingWizard
        categories={categories.map((c) => ({
          ...c,
          measurementFields: Array.isArray(c.measurementFields)
            ? (c.measurementFields as string[])
            : [],
        }))}
        studioActive={tailor.status === "ACTIVE"}
        initial={{
          id: null,
          slug: null,
          title: "",
          categoryId: categories[0]?.id ?? "",
          description: "",
          basePriceMinor: 0,
          turnaroundDays: 7,
          revisionsIncluded: 1,
          media: [],
          packages: [],
          addons: [],
          fulfilment: ["DROPOFF", "PICKUP"],
          active: false,
        }}
      />
    </div>
  )
}
