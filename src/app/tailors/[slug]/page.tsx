import type { Metadata } from "next"
import { notFound } from "next/navigation"
import {
  BadgeCheckIcon,
  ClockIcon,
  MapPinIcon,
  ScissorsIcon,
  StarIcon,
  TimerIcon,
} from "lucide-react"

import { ListingCard } from "@/components/listings/listing-card"
import { RecordView } from "@/components/recently-viewed"
import { SaveButton } from "@/components/save-button"
import { PortfolioGrid } from "@/components/storefront/portfolio-grid"
import { Card, CardContent } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatRating } from "@/lib/format"
import { getStorefront } from "@/lib/listings"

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
  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "LocalBusiness",
    name: store.businessName,
    description: store.bio,
    url: `${siteUrl}/tailors/${store.slug}`,
  }
  if (store.address) {
    jsonLd.address = { "@type": "PostalAddress", streetAddress: store.address }
  }
  if (store.lat != null && store.lng != null) {
    jsonLd.geo = { "@type": "GeoCoordinates", latitude: store.lat, longitude: store.lng }
  }
  if (store.ratingCount > 0) {
    jsonLd.aggregateRating = {
      "@type": "AggregateRating",
      ratingValue: Number(store.ratingAvg.toFixed(2)),
      reviewCount: store.ratingCount,
      bestRating: 5,
      worstRating: 1,
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6">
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
                  <BadgeCheckIcon className="size-4" aria-hidden="true" /> Verified
                </span>
              ) : null}
            </h1>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-muted-foreground">
              {store.ratingCount > 0 ? (
                <span className="tnum flex items-center gap-1 font-medium text-foreground">
                  <StarIcon className="size-4 fill-warning text-warning" aria-hidden="true" />
                  {formatRating(store.ratingAvg)}
                  <span className="font-normal text-muted-foreground">
                    ({store.ratingCount})
                  </span>
                </span>
              ) : (
                <span>New on E-Tailor</span>
              )}
              {store.responseMinutesAvg != null ? (
                <span className="flex items-center gap-1">
                  <TimerIcon className="size-3.5" aria-hidden="true" />
                  Replies in ~{store.responseMinutesAvg} min
                </span>
              ) : null}
              {store.onTimeRate != null ? (
                <span className="flex items-center gap-1">
                  <ScissorsIcon className="size-3.5" aria-hidden="true" />
                  {Math.round(store.onTimeRate * 100)}% on time
                </span>
              ) : null}
            </p>
            {store.address ? (
              <p className="flex items-center gap-1 text-small text-muted-foreground">
                <MapPinIcon className="size-3.5 shrink-0" aria-hidden="true" />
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
          {store.portfolio.length > 0 ? (
            <PortfolioGrid items={store.portfolio} />
          ) : (
            <div className="rounded-lg border border-dashed border-border bg-surface-2 p-10 text-center">
              <p className="font-display text-h3">No portfolio photos yet</p>
            </div>
          )}
        </TabsContent>

        <TabsContent value="reviews" className="mt-6">
          {store.ratingCount > 0 ? (
            <Card className="max-w-md">
              <CardContent className="flex items-center gap-4 p-6">
                <p className="tnum font-display text-h1 font-semibold text-foreground">
                  {formatRating(store.ratingAvg)}
                </p>
                <div className="flex flex-col gap-1">
                  <p className="flex items-center gap-1" aria-hidden="true">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <StarIcon
                        key={i}
                        className={`size-4 ${
                          i < Math.round(store.ratingAvg)
                            ? "fill-warning text-warning"
                            : "text-border"
                        }`}
                      />
                    ))}
                  </p>
                  <p className="text-small text-muted-foreground">
                    Based on {store.ratingCount} completed order
                    {store.ratingCount === 1 ? "" : "s"}
                  </p>
                </div>
              </CardContent>
            </Card>
          ) : null}
          <div className="mt-4 rounded-lg border border-dashed border-border bg-surface-2 p-10 text-center">
            <p className="font-display text-h3">Reviews arrive with completed orders</p>
            <p className="mt-1 flex items-center justify-center gap-1.5 text-small text-muted-foreground">
              <ClockIcon className="size-3.5" aria-hidden="true" />
              Only customers with a completed order can review — that&apos;s
              how ratings here stay honest.
            </p>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
