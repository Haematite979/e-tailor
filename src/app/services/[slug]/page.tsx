import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ListingCard } from "@/components/listings/listing-card"
import { OrderPanel } from "@/components/listings/order-panel"
import { InquiryButton } from "@/components/chat/inquiry-button"
import { RecordView } from "@/components/recently-viewed"
import { SaveButton } from "@/components/save-button"
import { Gallery } from "@/components/storefront/gallery"
import { fulfilmentLabel, measurementInfo } from "@/lib/catalog"
import { formatMoney, formatRating, formatTurnaround } from "@/lib/format"
import { getServiceBySlug } from "@/lib/listings"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BadgeCheckIcon,
  ChevronRightIcon,
  Clock01Icon,
  Location01Icon,
  RulerIcon,
  ShieldCheckIcon,
  StarIcon,
  StopWatchIcon,
  TruckIcon,
} from "@hugeicons/core-free-icons"

/**
 * Service listing detail (Step 6, spec Sections 2/3.2): price, turnaround,
 * what's included, fabric options, add-ons, measurement requirements,
 * tailor card, escrow copy, mobile sticky order bar. Public + ISR.
 */
export const revalidate = 300

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const service = await getServiceBySlug(slug)
  if (!service) return { title: "Service not found" }
  const ogImage =
    service.media[0] && !service.media[0].endsWith(".svg")
      ? service.media[0]
      : "/og-default.png" // scrapers (WhatsApp/Facebook) don't render SVG
  return {
    title: `${service.title} — ${service.tailor.businessName}`,
    description:
      service.description.length > 155
        ? `${service.description.slice(0, 152).trimEnd()}…`
        : service.description,
    alternates: { canonical: `/services/${service.slug}` },
    openGraph: { images: [ogImage] },
  }
}

export default async function ServicePage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const service = await getServiceBySlug(slug)
  if (!service) notFound()

  const siteUrl = process.env.NEXTAUTH_URL ?? "http://localhost:3000"
  const fromPrice = Math.min(
    service.basePriceMinor,
    ...service.packages.map((p) => p.priceMinor),
  )
  /* Structured data (spec 3.2/15): Service + offers, plus a BreadcrumbList
     mirroring the visual breadcrumb (Home → tailor storefront → service). */
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Service",
        "@id": `${siteUrl}/services/${service.slug}#service`,
        name: service.title,
        description: service.description,
        url: `${siteUrl}/services/${service.slug}`,
        provider: {
          "@type": "LocalBusiness",
          name: service.tailor.businessName,
          url: `${siteUrl}/tailors/${service.tailor.slug}`,
        },
        serviceType: service.category.name,
        offers: {
          "@type": "Offer",
          price: (fromPrice / 100).toFixed(2),
          priceCurrency: "NGN",
          availability: "https://schema.org/InStock",
        },
      },
      {
        "@type": "BreadcrumbList",
        "@id": `${siteUrl}/services/${service.slug}#breadcrumb`,
        itemListElement: [
          {
            "@type": "ListItem",
            position: 1,
            name: "Home",
            item: siteUrl,
          },
          {
            "@type": "ListItem",
            position: 2,
            name: service.tailor.businessName,
            item: `${siteUrl}/tailors/${service.tailor.slug}`,
          },
          {
            "@type": "ListItem",
            position: 3,
            name: service.title,
            item: `${siteUrl}/services/${service.slug}`,
          },
        ],
      },
    ],
  }

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 pt-6 pb-28 sm:px-6 lg:pb-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />

      {/* Breadcrumbs */}
      <nav aria-label="Breadcrumb" className="mb-4">
        <ol className="flex flex-wrap items-center gap-1 text-small text-muted-foreground">
          <li>
            <Link href="/" className="underline-offset-4 hover:underline">
              Home
            </Link>
          </li>
          <HugeiconsIcon icon={ChevronRightIcon} className="size-3.5" aria-hidden="true" />
          <li>
            <Link
              href={`/tailors/${service.tailor.slug}`}
              className="underline-offset-4 hover:underline"
            >
              {service.tailor.businessName}
            </Link>
          </li>
          <HugeiconsIcon icon={ChevronRightIcon} className="size-3.5" aria-hidden="true" />
          <li aria-current="page" className="text-foreground">
            {service.title}
          </li>
        </ol>
      </nav>

      <RecordView
        entry={{
          kind: "service",
          slug: service.slug,
          title: service.title,
          image: service.media[0] ?? "/img/portfolio/ankara-dress.svg",
          priceMinor: Math.min(
            service.basePriceMinor,
            ...service.packages.map((p) => p.priceMinor),
          ),
        }}
      />

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_380px]">
        {/* Main column */}
        <div className="flex min-w-0 flex-col gap-8">
          <Gallery images={service.media} title={service.title} />

          <header className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-border bg-surface-2 px-3 py-1 text-small text-muted-foreground">
                {service.category.name}
              </span>
              {service.tailor.verified ? (
                <span className="inline-flex items-center gap-1 rounded-full border-success/30 bg-success/10 px-2.5 py-1 text-small font-semibold text-success">
                  <HugeiconsIcon icon={BadgeCheckIcon} className="size-3.5" aria-hidden="true" /> Verified tailor
                </span>
              ) : null}
            </div>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h1 className="font-display text-h1">{service.title}</h1>
              <SaveButton kind="listing" id={service.id} autoHydrate className="bg-surface" />
            </div>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-small text-muted-foreground">
              <Link
                href={`/tailors/${service.tailor.slug}`}
                className="font-medium text-foreground underline-offset-4 hover:underline"
              >
                {service.tailor.businessName}
              </Link>
              {service.tailor.ratingCount > 0 ? (
                <span className="tnum flex items-center gap-1">
                  <HugeiconsIcon icon={StarIcon} className="size-3.5 fill-warning text-warning" aria-hidden="true" />
                  {formatRating(service.tailor.ratingAvg)} ({service.tailor.ratingCount})
                </span>
              ) : null}
              {service.tailor.responseMinutesAvg != null ? (
                <span className="flex items-center gap-1">
                  <HugeiconsIcon icon={StopWatchIcon} className="size-3.5" aria-hidden="true" />
                  Replies in ~{service.tailor.responseMinutesAvg} min
                </span>
              ) : null}
            </p>
          </header>

          <section aria-label="Description" className="text-body text-foreground">
            <p className="whitespace-pre-line">{service.description}</p>
          </section>

          {/* Facts strip */}
          <section
            aria-label="Service details"
            className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface p-4 sm:grid-cols-3"
          >
            <div className="flex flex-col gap-1">
              <p className="flex items-center gap-1.5 text-small text-muted-foreground">
                <HugeiconsIcon icon={Clock01Icon} className="size-3.5" aria-hidden="true" /> Turnaround
              </p>
              <p className="tnum text-small font-medium text-foreground">
                {formatTurnaround(service.turnaroundDays)}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <p className="flex items-center gap-1.5 text-small text-muted-foreground">
                <HugeiconsIcon icon={ShieldCheckIcon} className="size-3.5" aria-hidden="true" /> Revisions
              </p>
              <p className="tnum text-small font-medium text-foreground">
                {service.revisionsIncluded} included
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <p className="flex items-center gap-1.5 text-small text-muted-foreground">
                <HugeiconsIcon icon={TruckIcon} className="size-3.5" aria-hidden="true" /> Fulfilment
              </p>
              <p className="text-small font-medium text-foreground">
                {service.fulfilment.map(fulfilmentLabel).join(" · ")}
              </p>
            </div>
          </section>

          {/* Measurement requirements (category-driven, spec 3.2) */}
          {service.measurementFields.length > 0 ? (
            <section
              aria-label="What we'll measure"
              className="rounded-lg border border-border bg-surface p-4"
            >
              <h2 className="flex items-center gap-2 font-display text-h3">
                <HugeiconsIcon icon={RulerIcon} className="size-4 text-muted-foreground" aria-hidden="true" />
                Measurements at checkout
              </h2>
              <p className="mt-1 text-small text-muted-foreground">
                You&apos;ll provide these when you order — with illustrated
                how-to-measure hints. Saved profiles fill them in one tap.
              </p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {service.measurementFields.map((field) => (
                  <li
                    key={field}
                    className="rounded-full border border-border bg-surface-2 px-3 py-1 text-small text-foreground"
                  >
                    {measurementInfo(field).label}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {/* Escrow trust banner (Section 6 trust signals) */}
          <section
            aria-label="Payment protection"
            className="flex items-start gap-3 rounded-lg border border-success/40 bg-success/10 p-4"
          >
            <HugeiconsIcon icon={ShieldCheckIcon} className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
            <div className="text-small">
              <p className="font-semibold text-foreground">Escrow-protected order</p>
              <p className="text-muted-foreground">
                Your money is held safely until you approve the finished work.
                The tailor is paid after you confirm delivery — or after the
                72-hour auto-release window if everything is in order.
              </p>
            </div>
          </section>

          {/* More from this tailor */}
          {service.more.length > 0 ? (
            <section aria-label={`More services from ${service.tailor.businessName}`}>
              <h2 className="mb-4 font-display text-h3">
                More from {service.tailor.businessName}
              </h2>
              <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
                {service.more.map((listing, i) => (
                  <ListingCard key={listing.id} listing={listing} priority={false} />
                ))}
              </div>
            </section>
          ) : null}
        </div>

        {/* Order column */}
        <aside className="min-w-0 lg:sticky lg:top-20 lg:self-start" aria-label="Order">
          <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-5 shadow-sm">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-small text-muted-foreground">From</p>
              <p className="tnum font-display text-h2 font-semibold text-foreground">
                {formatMoney(fromPrice)}
              </p>
            </div>
            <OrderPanel
              listingId={service.id}
              slug={service.slug}
              tailorSlug={service.tailor.slug}
              tailorName={service.tailor.businessName}
              title={service.title}
              basePriceMinor={service.basePriceMinor}
              turnaroundDays={service.turnaroundDays}
              revisionsIncluded={service.revisionsIncluded}
              packages={service.packages}
              addons={service.addons}
            />
          </div>

          {/* Pre-order inquiry (Step 11, spec 3.7) */}
          <div className="mt-4">
            <InquiryButton
              listingId={service.id}
              label={`Message ${service.tailor.businessName}`}
              variant="secondary"
              size="lg"
              className="w-full"
            />
            <p className="mt-2 text-center text-micro text-muted-foreground">
              Ask about fabric, timing or sizing before you order.
            </p>
          </div>

          {/* Tailor mini-card */}
          <Link
            href={`/tailors/${service.tailor.slug}`}
            className="pressable mt-4 flex items-center gap-3 rounded-lg border border-border bg-surface p-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {service.tailor.coverImage ? (
              <Image
                src={service.tailor.coverImage}
                alt=""
                width={56}
                height={56}
                className="size-14 shrink-0 rounded-md border border-border object-cover"
              />
            ) : (
              <div
                aria-hidden="true"
                className="flex size-14 shrink-0 items-center justify-center rounded-md border border-border bg-surface-2 font-display text-h3 text-accent-text"
              >
                {service.tailor.businessName.charAt(0)}
              </div>
            )}
            <div className="flex min-w-0 flex-col">
              <p className="flex items-center gap-1.5 font-medium text-foreground">
                {service.tailor.businessName}
                {service.tailor.verified ? (
                  <HugeiconsIcon icon={BadgeCheckIcon} className="size-4 shrink-0 text-info" aria-hidden="true" />
                ) : null}
              </p>
              {service.tailor.address ? (
                <p className="flex items-center gap-1 truncate text-small text-muted-foreground">
                  <HugeiconsIcon icon={Location01Icon} className="size-3.5 shrink-0" aria-hidden="true" />
                  {service.tailor.address}
                </p>
              ) : null}
              <p className="text-small text-muted-foreground underline underline-offset-4">
                View storefront
              </p>
            </div>
          </Link>
        </aside>
      </div>
    </div>
  )
}
