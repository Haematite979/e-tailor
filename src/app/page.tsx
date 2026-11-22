import { Suspense } from "react"
import Link from "next/link"
import {
  BadgeCheckIcon,
  ClockIcon,
  ShieldCheckIcon,
} from "lucide-react"

import { UiKitDemo } from "@/components/demo/ui-kit-demo"
import { SearchBar } from "@/components/search/search-bar"
import { RecentlyViewedStrip } from "@/components/recently-viewed"
import { HeroDoodles, StitchDivider, EthnicDivider } from "@/components/doodles"
import { TailorCard } from "@/components/tailor-card"
import { Skeleton } from "@/components/ui/skeleton"
import { getCategoriesWithCounts, getTopTailors } from "@/lib/queries"

export default function Home() {
  const siteUrl = process.env.NEXTAUTH_URL ?? "http://localhost:3000"
  /* Sitelinks search box (spec Section 15): /search is URL-driven, so the
     q parameter is the canonical entry point for search deep links. */
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "Fitisha",
    url: siteUrl,
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${siteUrl}/search?q={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  }
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <Hero />
      <CategoriesStrip />
      <RecentlyViewedStrip />
      <TopTailors />
      <EthnicDivider className="py-4" />
      <HowItWorks />
      <UiKitSection />
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Hero                                                                 */
/* ------------------------------------------------------------------ */
function Hero() {
  return (
    /* -mt/pt pair pulls the hero surface up behind the floating navbar
     * islands (D-113): 76px = the header's in-flow height (pt-3 + 52px
     * pill + pb-3). The pt cancels it for the content inside, so only the
     * hero background + doodles extend under the pills — the inspo's
     * full-bleed-sky-behind-the-navbar effect. */
    <section className="relative -mt-[76px] overflow-hidden border-b border-border bg-surface pt-[76px]">
      <HeroDoodles />
      <StitchDivider className="absolute inset-x-0 bottom-3" />
      <div className="relative mx-auto flex w-full max-w-[1280px] flex-col items-center gap-6 px-4 py-16 text-center sm:px-6 sm:py-24">
        <p className="inline-flex items-center gap-2 rounded-full border border-border bg-surface-2 px-4 py-1.5 text-small font-medium text-muted-foreground">
          <ShieldCheckIcon className="size-4 text-success" aria-hidden="true" />
          Escrow-protected tailoring marketplace
        </p>
        <h1 className="max-w-3xl font-display text-display font-semibold text-foreground">
          Great clothes, made for you.
        </h1>
        <p className="max-w-xl text-body text-muted-foreground">
          Browse verified tailors near you, pay safely into escrow, and track
          your order all the way to delivery.
        </p>
        <SearchBar />
        <ul className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-small text-muted-foreground">
          <li className="flex items-center gap-1.5">
            <BadgeCheckIcon className="size-4 text-info" aria-hidden="true" />
            Verified tailors
          </li>
          <li className="flex items-center gap-1.5">
            <ShieldCheckIcon className="size-4 text-success" aria-hidden="true" />
            Money held safely until you approve
          </li>
          <li className="flex items-center gap-1.5">
            <ClockIcon className="size-4 text-warning" aria-hidden="true" />
            Track every step
          </li>
        </ul>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* Categories strip                                                     */
/* ------------------------------------------------------------------ */
function CategoriesStrip() {
  return (
    <section id="categories" aria-label="Categories" className="scroll-mt-24 border-b border-border">
      <div className="mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6">
        <Suspense fallback={<CategoryChipsSkeleton />}>
          <CategoryChips />
        </Suspense>
      </div>
    </section>
  )
}

async function CategoryChips() {
  const categories = await getCategoriesWithCounts()
  return (
    <ul className="flex snap-x gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
      {categories.map((c) => (
        <li key={c.id} className="snap-start">
          <Link
            href={`/categories/${c.slug}`}
            className="pressable inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-full border border-border bg-surface px-4 text-small font-medium text-foreground shadow-sm hoverfine:border-accent/40 hoverfine:bg-surface-2"
          >
            {c.name}
            <span className="tnum rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted-foreground">
              {c.listingCount}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

function CategoryChipsSkeleton() {
  return (
    <ul className="flex gap-2 overflow-hidden" aria-hidden="true">
      {Array.from({ length: 6 }).map((_, i) => (
        <li key={i}>
          <Skeleton className="h-11 w-28 rounded-full" />
        </li>
      ))}
    </ul>
  )
}

/* ------------------------------------------------------------------ */
/* Top-rated tailors (from the database)                                */
/* ------------------------------------------------------------------ */
function TopTailors() {
  return (
    <section id="tailors" aria-labelledby="tailors-heading" className="scroll-mt-24 border-b border-border">
      <div className="mx-auto w-full max-w-[1280px] px-4 py-16 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <h2 id="tailors-heading" className="font-display text-h1 font-semibold text-foreground">
              Top-rated tailors
            </h2>
            <p className="text-body text-muted-foreground">
              Verified, active, and rated by customers with completed orders.
            </p>
          </div>
          <Link
            href="/search"
            className="inline-flex min-h-11 items-center rounded-full px-4 text-small font-semibold text-accent-text transition-colors duration-150 ease-out hoverfine:bg-surface-2"
          >
            Browse all tailors →
          </Link>
        </div>
        <div className="mt-8">
          <Suspense fallback={<TailorsGridSkeleton />}>
            <TailorsGrid />
          </Suspense>
        </div>
      </div>
    </section>
  )
}

async function TailorsGrid() {
  const tailors = await getTopTailors()
  return (
    <ul className="stagger grid grid-cols-2 gap-4 lg:grid-cols-4">
      {tailors.map((t, i) => (
        <li key={t.id}>
          <TailorCard tailor={t} priority={i < 2} />
        </li>
      ))}
    </ul>
  )
}

function TailorsGridSkeleton() {
  return (
    <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-hidden="true">
      {Array.from({ length: 4 }).map((_, i) => (
        <li
          key={i}
          className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm"
        >
          <Skeleton className="aspect-[4/3] h-auto rounded-none" />
          <div className="flex flex-col gap-2.5 p-4">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-2/5" />
          </div>
        </li>
      ))}
    </ul>
  )
}

/* ------------------------------------------------------------------ */
/* How it works                                                         */
/* ------------------------------------------------------------------ */
function HowItWorks() {
  const steps = [
    {
      title: "Choose your tailor",
      body: "Browse portfolios, prices, and turnaround times. Save your favourites and message before you commit.",
    },
    {
      title: "Pay into escrow",
      body: "Your money is held safely by the platform. The tailor only gets paid after you confirm the work is good.",
    },
    {
      title: "Track to delivery",
      body: "Follow progress photos and milestones, approve the fit, and confirm delivery — all in one place.",
    },
  ] as const

  return (
    <section id="how-it-works" aria-labelledby="how-heading" className="scroll-mt-24 border-b border-border bg-surface">
      <div className="mx-auto w-full max-w-[1280px] px-4 py-16 sm:px-6 sm:py-24">
        <h2 id="how-heading" className="text-center font-display text-h1 font-semibold text-foreground">
          How it works
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-center text-body text-muted-foreground">
          Three steps from idea to a garment that fits — with your money
          protected the whole way.
        </p>
        <ol className="stagger mt-12 grid gap-6 md:grid-cols-3">
          {steps.map((step, i) => (
            <li
              key={step.title}
              className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-6 shadow-sm"
            >
              <span
                aria-hidden="true"
                className="font-display text-h1 font-semibold text-accent-text"
              >
                {String(i + 1).padStart(2, "0")}
              </span>
              <h3 className="font-display text-h3 font-semibold text-foreground">{step.title}</h3>
              <p className="text-small text-muted-foreground">{step.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/* UI kit showcase (Step 2 verification)                                */
/* ------------------------------------------------------------------ */
function UiKitSection() {
  return (
    <section id="ui-kit" aria-labelledby="ui-kit-heading" className="bg-surface-2/50">
      <div className="mx-auto w-full max-w-[1280px] px-4 py-16 sm:px-6 sm:py-24">
        <div className="flex flex-col gap-2">
          <h2 id="ui-kit-heading" className="font-display text-h1 font-semibold text-foreground">
            The UI kit
          </h2>
          <p className="max-w-2xl text-body text-muted-foreground">
            Every component below follows the motion system: exact transition
            properties (never <code className="rounded bg-surface px-1.5 py-0.5 text-small">transition: all</code>),
            no <code className="rounded bg-surface px-1.5 py-0.5 text-small">scale(0)</code> entrances,
            no ease-in, keyboard-driven actions stay instant, and everything
            finishes under 300ms.
          </p>
        </div>
        <div className="mt-10">
          <UiKitDemo />
        </div>
      </div>
    </section>
  )
}
