import Image from "next/image"
import Link from "next/link"
import { SaveButton } from "@/components/save-button"
import { InteractiveCard } from "@/components/ui/card"
import { formatMoney, formatRating, formatTurnaround } from "@/lib/format"
import type { TailorCardData } from "@/lib/types"
import { HugeiconsIcon } from "@hugeicons/react"
import { BadgeCheckIcon, Clock01Icon, Location01Icon, SparklesIcon, StarIcon, StopWatchIcon } from "@hugeicons/core-free-icons"

/**
 * Photo-first tailor card (Section 9): cover image with reserved aspect
 * ratio, rating, "from" price, turnaround, distance-ready location line,
 * verified badge. Hover lift is gated to hover-capable devices; press scale
 * applies on touch. The whole card is one stretched link; the save button
 * sits above it.
 *
 * Search results pass the optional extras: distance from the "near"
 * point, trust badges (spec 3.1), and the matched services that survived
 * the query/filters — plus a database-wired SaveButton.
 */
export function TailorCard({
  tailor,
  priority = false,
  initialSaved,
}: {
  tailor: TailorCardData
  priority?: boolean
  initialSaved?: boolean
}) {
  const extraBadges = (tailor.badges ?? []).filter((b) => b !== "VERIFIED")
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
            <HugeiconsIcon icon={BadgeCheckIcon} className="size-3.5 text-info" aria-hidden="true" />
            Verified
          </span>
        )}
        <div className="absolute top-2 right-2">
          {tailor.id ? (
            <SaveButton
              kind="tailor"
              id={tailor.id}
              saved={initialSaved}
              autoHydrate={initialSaved === undefined}
            />
          ) : (
            <SaveButton />
          )}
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
          <HugeiconsIcon icon={Location01Icon} className="size-3.5 shrink-0" aria-hidden="true" />
          {tailor.location}
          {tailor.distanceKm != null && (
            <span className="tnum">· {tailor.distanceKm} km away</span>
          )}
        </p>
        <p className="flex items-center gap-3 text-small text-muted-foreground">
          <span className="tnum flex items-center gap-1 font-medium text-foreground">
            <HugeiconsIcon icon={StarIcon} className="size-3.5 fill-warning text-warning" aria-hidden="true" />
            {formatRating(tailor.ratingAvg)}
            <span className="font-normal text-muted-foreground">({tailor.ratingCount})</span>
          </span>
          <span className="flex items-center gap-1">
            <HugeiconsIcon icon={Clock01Icon} className="size-3.5 shrink-0" aria-hidden="true" />
            replies in ~{tailor.responseMinutesAvg}m
          </span>
        </p>
        {extraBadges.length > 0 && (
          <ul className="mt-0.5 flex flex-wrap gap-1.5">
            {extraBadges.map((badge) => (
              <li
                key={badge}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 px-2 py-0.5 text-xs font-medium text-foreground"
              >
                {badge === "TOP_RATED" && (
                  <>
                    <HugeiconsIcon icon={StarIcon} className="size-3 fill-warning text-warning" aria-hidden="true" />
                    Top rated
                  </>
                )}
                {badge === "FAST_RESPONDER" && (
                  <>
                    <HugeiconsIcon icon={StopWatchIcon} className="size-3 text-success" aria-hidden="true" />
                    Fast responder
                  </>
                )}
                {badge === "NEW" && (
                  <>
                    <HugeiconsIcon icon={SparklesIcon} className="size-3 text-accent-text" aria-hidden="true" />
                    New
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="tnum mt-1 text-small text-foreground">
          From{" "}
          <span className="font-semibold">
            {formatMoney(tailor.fromPriceMinor, tailor.currency)}
          </span>
          <span className="text-muted-foreground"> · {formatTurnaround(tailor.turnaroundDays)}</span>
        </p>
        {tailor.matched && tailor.matched.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1.5 border-t border-border pt-2.5">
            {tailor.matched.map((service) => (
              <li key={service.slug}>
                <Link
                  href={`/services/${service.slug}`}
                  className="pressable flex items-center justify-between gap-2 rounded-md border border-border bg-surface-2 px-2.5 py-1.5 text-xs hoverfine:border-accent/40"
                >
                  <span className="truncate font-medium text-foreground">{service.title}</span>
                  <span className="tnum shrink-0 text-muted-foreground">
                    from {formatMoney(service.fromPriceMinor, tailor.currency)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </InteractiveCard>
  )
}
