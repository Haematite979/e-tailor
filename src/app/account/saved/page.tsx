import type { Metadata } from "next"
import Link from "next/link"
import Image from "next/image"

import { SaveButton } from "@/components/save-button"
import { Button } from "@/components/ui/button"
import { db } from "@/lib/db"
import { formatMoney, formatTurnaround } from "@/lib/format"
import { fromPriceMinor } from "@/lib/listings"
import { requireUser } from "@/lib/rbac"
import { HugeiconsIcon } from "@hugeicons/react"
import { ChevronRightIcon, HeartIcon, ScissorsIcon, Store01Icon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Saved tailors & services" }

/**
 * /account/saved (spec Section 2 — wishlist / favourite tailors and
 * listings). Two sections; every card's save button is wired so removing
 * something here updates immediately.
 */
export default async function SavedPage() {
  const user = await requireUser("/account/saved")

  const favorites = await db.favorite.findMany({
    where: { userId: user.id },
    orderBy: { createdAt: "desc" },
    select: {
      createdAt: true,
      tailor: {
        select: {
          id: true,
          slug: true,
          businessName: true,
          address: true,
          ratingAvg: true,
          ratingCount: true,
          portfolio: { orderBy: { createdAt: "asc" }, take: 1, select: { image: true, caption: true } },
        },
      },
      listing: {
        select: {
          id: true,
          slug: true,
          title: true,
          turnaroundDays: true,
          basePriceMinor: true,
          media: true,
          packages: { select: { priceMinor: true } },
          tailor: { select: { businessName: true, slug: true } },
        },
      },
    },
  })

  const savedTailors = favorites.filter((f) => f.tailor !== null)
  const savedListings = favorites.filter((f) => f.listing !== null)

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-10 sm:px-6">
      <nav aria-label="Breadcrumb" className="mb-4">
        <ol className="flex flex-wrap items-center gap-1 text-small text-muted-foreground">
          <li>
            <Link href="/" className="underline-offset-4 hover:underline">
              Home
            </Link>
          </li>
          <HugeiconsIcon icon={ChevronRightIcon} className="size-3.5" aria-hidden="true" />
          <li>
            <Link href="/account" className="underline-offset-4 hover:underline">
              Account
            </Link>
          </li>
          <HugeiconsIcon icon={ChevronRightIcon} className="size-3.5" aria-hidden="true" />
          <li aria-current="page" className="text-foreground">
            Saved
          </li>
        </ol>
      </nav>

      <header className="mb-8 flex flex-col gap-1">
        <h1 className="font-display text-h1 font-semibold text-foreground">Saved</h1>
        <p className="text-body text-muted-foreground">
          Tailors and services you hearted while browsing. They stay here until
          you remove them.
        </p>
      </header>

      {favorites.length === 0 ? (
        <EmptySaved />
      ) : (
        <div className="flex flex-col gap-12">
          <section aria-labelledby="saved-tailors-heading">
            <h2
              id="saved-tailors-heading"
              className="mb-4 flex items-center gap-2 font-display text-h2 font-semibold text-foreground"
            >
              <HugeiconsIcon icon={Store01Icon} className="size-5 text-muted-foreground" aria-hidden="true" />
              Tailors
              <span className="tnum text-small font-normal text-muted-foreground">
                ({savedTailors.length})
              </span>
            </h2>
            {savedTailors.length === 0 ? (
              <p className="text-small text-muted-foreground">
                No saved tailors yet — tap the heart on any tailor card.
              </p>
            ) : (
              <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {savedTailors.map(({ tailor }) => {
                  if (!tailor) return null
                  const cover = tailor.portfolio[0]
                  return (
                    <li
                      key={tailor.id}
                      className="relative overflow-hidden rounded-lg border border-border bg-surface shadow-sm"
                    >
                      <div className="relative aspect-[4/3] w-full">
                        <Image
                          src={cover?.image ?? "/img/portfolio/ankara-dress.svg"}
                          alt={`${tailor.businessName} — sample work`}
                          fill
                          sizes="(max-width: 640px) 50vw, 25vw"
                          className="object-cover"
                        />
                        <div className="absolute top-2 right-2">
                          <SaveButton kind="tailor" id={tailor.id} saved />
                        </div>
                      </div>
                      <Link href={`/tailors/${tailor.slug}`} className="block p-4">
                        <p className="font-display text-h3 font-semibold text-foreground">
                          {tailor.businessName}
                        </p>
                        <p className="tnum mt-1 text-small text-muted-foreground">
                          ★ {tailor.ratingAvg.toFixed(1)} ({tailor.ratingCount}) ·{" "}
                          {tailor.address?.split(",").slice(-2).join(", ").trim() || "Lagos"}
                        </p>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="saved-services-heading">
            <h2
              id="saved-services-heading"
              className="mb-4 flex items-center gap-2 font-display text-h2 font-semibold text-foreground"
            >
              <HugeiconsIcon icon={ScissorsIcon} className="size-5 text-muted-foreground" aria-hidden="true" />
              Services
              <span className="tnum text-small font-normal text-muted-foreground">
                ({savedListings.length})
              </span>
            </h2>
            {savedListings.length === 0 ? (
              <p className="text-small text-muted-foreground">
                No saved services yet — tap the heart on any service page.
              </p>
            ) : (
              <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {savedListings.map(({ listing }) => {
                  if (!listing) return null
                  const cover = (listing.media as string[])[0]
                  return (
                    <li
                      key={listing.id}
                      className="relative overflow-hidden rounded-lg border border-border bg-surface shadow-sm"
                    >
                      <div className="relative aspect-[4/3] w-full">
                        <Image
                          src={cover ?? "/img/portfolio/ankara-dress.svg"}
                          alt={listing.title}
                          fill
                          sizes="(max-width: 640px) 50vw, 25vw"
                          className="object-cover"
                        />
                        <div className="absolute top-2 right-2">
                          <SaveButton kind="listing" id={listing.id} saved />
                        </div>
                      </div>
                      <Link href={`/services/${listing.slug}`} className="block p-4">
                        <p className="font-display text-h3 font-semibold text-foreground">
                          {listing.title}
                        </p>
                        <p className="mt-1 text-small text-muted-foreground">
                          by {listing.tailor.businessName}
                        </p>
                        <p className="tnum mt-1 text-small text-foreground">
                          From{" "}
                          <span className="font-semibold">
                            {formatMoney(
                              fromPriceMinor(listing.basePriceMinor, listing.packages),
                              "NGN",
                            )}
                          </span>
                          <span className="text-muted-foreground">
                            {" "}
                            · {formatTurnaround(listing.turnaroundDays)}
                          </span>
                        </p>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  )
}

function EmptySaved() {
  return (
    <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed border-border bg-surface px-6 py-16 text-center">
      <span className="inline-flex size-14 items-center justify-center rounded-full bg-surface-2">
        <HugeiconsIcon icon={HeartIcon} className="size-7 text-muted-foreground" aria-hidden="true" />
      </span>
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-h3 font-semibold text-foreground">Nothing saved yet</h2>
        <p className="max-w-md text-small text-muted-foreground">
          Tap the heart on a tailor or service while browsing and it will wait
          for you here — perfect for shortlisting before a big order.
        </p>
      </div>
      <Button asChild>
        <Link href="/search">Browse tailors</Link>
      </Button>
    </div>
  )
}
