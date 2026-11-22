import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { ListingCard } from "@/components/listings/listing-card"
import { PageScatter } from "@/components/doodles"
import { RecordView } from "@/components/recently-viewed"
import { SaveButton } from "@/components/save-button"
import { PortfolioGrid } from "@/components/storefront/portfolio-grid"
import { ReviewCard } from "@/components/reviews/review-card"
import { StarRating } from "@/components/reviews/star-rating"
import { Card, CardContent } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatRating } from "@/lib/format"
import { getStorefront } from "@/lib/listings"
import { HugeiconsIcon } from "@hugeicons/react"
import { BadgeCheckIcon, Clock01Icon, Location01Icon, ScissorsIcon, StarIcon, StopWatchIcon } from "@hugeicons/core-free-icons"

/**
 * Tailor storefront (Step 6, spec Sections 2/3.3): bio, portfolio,
 * services, reviews, response time, location. Public and cacheable —
 * ISR with a 5-minute baseline and on-demand revalidation from the
 * studio's listing actions (Section 10). Structured data: LocalBusiness
 * + AggregateRating (spec 3.3). No cookies/session are read here.
 */
export const revalidate = 300

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const store = await getStorefront(slug)
  if (!store) return { title: "Tailor not found" }
  return {
    title: `${store.businessName} — Tailor`,
    description:
      store.bio.length > 155 ? `${store.bio.slice(0, 152).trimEnd()}…` : store.bio,
    alternates: { canonical: `/tailors/${store.slug}` },
  }
}

export default async function StorefrontPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const store = await getStorefront(slug)
  if (!store) notFound()

  const siteUrl = process.env.NEXTAUTH_URL ?? "http://localhost:3000"
  /* Structured data (spec 3.3/15): LocalBusiness with geo/rating, plus a
     BreadcrumbList mirroring the visual breadcrumb (Home → storefront). */
  const business: Record<string, unknown> = {
    "@type": "LocalBusiness",
    "@id": `${siteUrl}/tailors/${store.slug}#business`,
    name: store.businessName,
    description: store.bio,
    url: `${siteUrl}/tailors/${store.slug}`,
  }
  if (store.address) {
    business.address = { "@type": "PostalAddress", streetAddress: store.address }
  }
  if (store.lat != null && store.lng != null) {
    business.geo = { "@type": "GeoCoordinates", latitude: store.lat, longitude: store.lng }
  }
  if (store.ratingCount > 0) {
    business.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: Number(store.ratingAvg.toFixed(2)),
      reviewCount: store.ratingCount,
      bestRating: 5,
      worstRating: 1,
    }
  }
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      business,
      {
        "@type": "BreadcrumbList",
        "@id": `${siteUrl}/tailors/${store.slug}#breadcrumb`,
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: siteUrl },
          {
            "@type": "ListItem",
            position: 2,
            name: store.businessName,
            item: `${siteUrl}/tailors/${store.slug}`,
          },
        ],
      },
    ],
  }

  return (
    <div className="relative mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6">
      <PageScatter />
      <RecordView
        entry={{
          kind: "tailor",
          slug: store.slug,
          title: store.businessName,
          image: store.portfolio[0]?.image ?? "/img/portfolio/ankara-dress.svg",
        }}
      />
      <script
        type="application/ld+json"
        // Static, server-generated structured data (spec 3.3).
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      {/* Header */}
      <header className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <div
            aria-hidden="true"
            className="flex size-16 items-center justify-center rounded-full border border-border bg-surface-2 font-display text-h2 text-accent-text"
          >
            {store.businessName.charAt(0)}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-2 font-display text-h1">
              {store.businessName}
              {store.verified ? (
                <span className="inline-flex items-center gap-1 rounded-full border-success/30 bg-success/10 px-2.5 py-1 text-small font-semibold text-success">
                  <HugeiconsIcon icon={BadgeCheckIcon} className="size-4" aria-hidden="true" /> Verified
                </span>
              ) : null}
            </h1>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-muted-foreground">
              {store.ratingCount > 0 ? (
                <span className="tnum flex items-center gap-1 font-medium text-foreground">
                  <HugeiconsIcon icon={StarIcon} className="size-4 fill-warning text-warning" aria-hidden="true" />
                  {formatRating(store.ratingAvg)}
                  <span className="font-normal text-muted-foreground">
                    ({store.ratingCount})
                  </span>
                </span>
              ) : (
                <span>New on Fitisha</span>
              )}
              {store.responseMinutesAvg != null ? (
                <span className="flex items-center gap-1">
                  <HugeiconsIcon icon={StopWatchIcon} className="size-3.5" aria-hidden="true" />
                  Replies in ~{store.responseMinutesAvg} min
                </span>
              ) : null}
              {store.onTimeRate != null ? (
                <span className="flex items-center gap-1">
                  <HugeiconsIcon icon={ScissorsIcon} className="size-3.5" aria-hidden="true" />
                  {Math.round(store.onTimeRate * 100)}% on time
                </span>
              ) : null}
            </p>
            {store.address ? (
              <p className="flex items-center gap-1 text-small text-muted-foreground">
                <HugeiconsIcon icon={Location01Icon} className="size-3.5 shrink-0" aria-hidden="true" />
                {store.address}
                {store.serviceRadiusKm ? ` · serves ${store.serviceRadiusKm}km around` : ""}
              </p>
            ) : null}
          </div>
          <div className="ml-auto">
            <SaveButton kind="tailor" id={store.id} autoHydrate />
          </div>
        </div>

        {store.categoryNames.length > 0 ? (
          <ul className="flex flex-wrap gap-2" aria-label="Categories">
            {store.categoryNames.map((name) => (
              <li
                key={name}
                className="rounded-full border border-border bg-surface-2 px-3 py-1 text-small text-muted-foreground"
              >
                {name}
              </li>
            ))}
          </ul>
        ) : null}

        <p className="max-w-3xl text-body text-foreground">{store.bio}</p>
      </header>

      {/* Storefront tabs (Section 8: seamless clip-path tab transition) */}
      <Tabs defaultValue="services" className="mt-8">
        <TabsList aria-label="Storefront sections">
          <TabsTrigger value="services">Services</TabsTrigger>
          <TabsTrigger value="portfolio">Portfolio</TabsTrigger>
          <TabsTrigger value="reviews">Reviews</TabsTrigger>
        </TabsList>

        <TabsContent value="services" className="mt-6">
          {/* Panel heading keeps h1 → h2 → card-h3 order valid (Step 16 a11y) */}
          <h2 className="sr-only">Services</h2>
          {store.listings.length > 0 ? (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
              {store.listings.map((listing, i) => (
                <ListingCard key={listing.id} listing={listing} priority={i < 2} />
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border bg-surface-2 p-10 text-center">
              <p className="font-display text-h3">No services yet</p>
              <p className="mt-1 text-small text-muted-foreground">
                This tailor hasn&apos;t published any services — check the portfolio below.
              </p>
            </div>
          )}
        </TabsContent>

        <TabsContent value="portfolio" className="mt-6">
          <h2 className="sr-only">Portfolio</h2>
          {store.portfolio.length > 0 ? (
            <PortfolioGrid items={store.portfolio} />
          ) : (
            <div className="rounded-lg border border-dashed border-border bg-surface-2 p-10 text-center">
              <p className="font-display text-h3">No portfolio photos yet</p>
            </div>
          )}
        </TabsContent>

        <TabsContent value="reviews" className="mt-6">
          <h2 className="sr-only">Reviews</h2>
          {store.ratingCount > 0 ? (
            <div className="flex flex-col gap-6">
              {/* Summary: big number + distribution histogram */}
              <div className="flex flex-col gap-6 rounded-lg border border-border bg-surface p-5 sm:flex-row sm:items-center sm:gap-10">
                <div className="flex shrink-0 flex-col items-center gap-1 sm:items-start">
                  <p className="tnum font-display text-h1 font-semibold text-foreground">
                    {formatRating(store.ratingAvg)}
                  </p>
                  <StarRating value={store.ratingAvg} />
                  <p className="text-small text-muted-foreground">
                    {store.ratingCount} review{store.ratingCount === 1 ? "" : "s"} from completed orders
                  </p>
                </div>
                <ul className="flex w-full flex-col gap-1.5" aria-label="Rating distribution">
                  {store.ratingDistribution.map((d) => {
                    const pct =
                      store.ratingCount > 0 ? Math.round((d.count / store.ratingCount) * 100) : 0
                    return (
                      <li key={d.stars} className="flex items-center gap-2 text-small">
                        <span className="tnum w-8 shrink-0 text-muted-foreground">{d.stars}★</span>
                        <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">
                          <span
                            className="block h-full rounded-full bg-accent"
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                        <span className="tnum w-8 shrink-0 text-right text-muted-foreground">
                          {d.count}
                        </span>
                      </li>
                    )
                  })}
                </ul>
              </div>

              {/* Latest reviews */}
              <ul className="flex flex-col gap-3">
                {store.reviews.map((review) => (
                  <li key={review.id}>
                    <ReviewCard
                      reportable
                      review={{
                        ...review,
                        photos: Array.isArray(review.photos) ? review.photos : [],
                      }}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border bg-surface-2 p-10 text-center">
              <p className="font-display text-h3">Reviews arrive with completed orders</p>
              <p className="mt-1 flex items-center justify-center gap-1.5 text-small text-muted-foreground">
                <HugeiconsIcon icon={Clock01Icon} className="size-3.5" aria-hidden="true" />
                Only customers with a completed order can review — that&apos;s
                how ratings here stay honest.
              </p>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
