import Image from "next/image"
import Link from "next/link"
import { InteractiveCard } from "@/components/ui/card"
import { formatMoney, formatTurnaround } from "@/lib/format"
import type { StorefrontListing } from "@/lib/listings"
import { HugeiconsIcon } from "@hugeicons/react"
import { Clock01Icon } from "@hugeicons/core-free-icons"

/**
 * Photo-first service card for storefronts and category grids (Section 9):
 * cover with reserved aspect ratio, "from" price, turnaround, category chip.
 * Hover lift is gated to hover-capable devices; press scale applies on
 * touch. The whole card is one stretched link.
 */
export function ListingCard({
  listing,
  priority = false,
}: {
  listing: StorefrontListing
  priority?: boolean
}) {
  return (
    <InteractiveCard className="relative gap-0">
      <div className="relative aspect-[4/3] w-full overflow-hidden">
        {listing.coverImage ? (
          <Image
            src={listing.coverImage}
            alt={`${listing.title} — ${listing.categoryName} by this tailor`}
            fill
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
            className="object-cover"
            priority={priority}
          />
        ) : (
          <div className="flex size-full items-center justify-center bg-surface-2 text-small text-muted-foreground">
            {listing.categoryName}
          </div>
        )}
        {listing.hasPackages ? (
          <span className="absolute top-3 left-3 rounded-full bg-surface/90 px-2.5 py-1 text-xs font-semibold text-foreground shadow-sm">
            Packages
          </span>
        ) : null}
      </div>

      <Link
        href={`/services/${listing.slug}`}
        className="absolute inset-0 z-10 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span className="sr-only">
          {listing.title} — from {formatMoney(listing.fromPriceMinor)},{" "}
          {formatTurnaround(listing.turnaroundDays)}
        </span>
      </Link>

      <div className="flex flex-col gap-1.5 p-4">
        <h3 className="font-display text-h3 font-semibold text-foreground">{listing.title}</h3>
        <p className="text-small text-muted-foreground">{listing.categoryName}</p>
        <p className="tnum mt-1 text-small text-foreground">
          From{" "}
          <span className="font-semibold">{formatMoney(listing.fromPriceMinor)}</span>
          <span className="text-muted-foreground">
            {" "}
            · {formatTurnaround(listing.turnaroundDays)}
          </span>
        </p>
        <p className="flex items-center gap-1 text-small text-muted-foreground">
          <HugeiconsIcon icon={Clock01Icon} className="size-3.5 shrink-0" aria-hidden="true" />
          {listing.revisionsIncluded} revision{listing.revisionsIncluded === 1 ? "" : "s"} included
        </p>
      </div>
    </InteractiveCard>
  )
}
