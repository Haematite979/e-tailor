import Image from "next/image"
import Link from "next/link"
import { BadgeCheckIcon, ClockIcon, MapPinIcon, StarIcon } from "lucide-react"

import { SaveButton } from "@/components/save-button"
import { InteractiveCard } from "@/components/ui/card"
import { formatMoney, formatRating, formatTurnaround } from "@/lib/format"
import type { TailorCardData } from "@/lib/types"

/**
 * Photo-first tailor card (Section 9): cover image with reserved aspect
 * ratio, rating, "from" price, turnaround, distance-ready location line,
 * verified badge. Hover lift is gated to hover-capable devices; press scale
 * applies on touch. The whole card is one stretched link; the save button
 * sits above it.
 */
export function TailorCard({
  tailor,
  priority = false,
}: {
  tailor: TailorCardData
  priority?: boolean
}) {
  return (
    <InteractiveCard className="relative gap-0">
      <div className="relative aspect-[4/3] w-full overflow-hidden">
        <Image
          src={tailor.coverImage}
          alt={`${tailor.businessName} — sample work: ${tailor.coverCaption}`}
          fill
          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
          className="object-cover"
          priority={priority}
        />
        {tailor.verified && (
          <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-surface/90 px-2.5 py-1 text-xs font-semibold text-foreground shadow-sm backdrop-blur-sm">
            <BadgeCheckIcon className="size-3.5 text-info" aria-hidden="true" />
            Verified
          </span>
        )}
        <div className="absolute top-2 right-2">
          <SaveButton />
        </div>
      </div>

      {/* Stretched link: the whole card is the target */}
      <Link
        href={`/tailors/${tailor.slug}`}
        className="absolute inset-0 z-10 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <span className="sr-only">
          View {tailor.businessName} storefront, rated {formatRating(tailor.ratingAvg)} out of 5
        </span>
      </Link>

      <div className="flex flex-col gap-1.5 p-4">
        <h3 className="font-display text-h3 font-semibold text-foreground">
          {tailor.businessName}
        </h3>
        <p className="flex items-center gap-1.5 text-small text-muted-foreground">
          <MapPinIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {tailor.location}
        </p>
        <p className="flex items-center gap-3 text-small text-muted-foreground">
          <span className="tnum flex items-center gap-1 font-medium text-foreground">
            <StarIcon className="size-3.5 fill-warning text-warning" aria-hidden="true" />
            {formatRating(tailor.ratingAvg)}
            <span className="font-normal text-muted-foreground">({tailor.ratingCount})</span>
          </span>
          <span className="flex items-center gap-1">
            <ClockIcon className="size-3.5 shrink-0" aria-hidden="true" />
            replies in ~{tailor.responseMinutesAvg}m
          </span>
        </p>
        <p className="tnum mt-1 text-small text-foreground">
          From{" "}
          <span className="font-semibold">
            {formatMoney(tailor.fromPriceMinor, tailor.currency)}
          </span>
          <span className="text-muted-foreground"> · {formatTurnaround(tailor.turnaroundDays)}</span>
        </p>
      </div>
    </InteractiveCard>
  )
}
