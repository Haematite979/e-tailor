import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { TailorCard } from "@/components/tailor-card"
import { Button } from "@/components/ui/button"
import { measurementLabel } from "@/lib/catalog"
import { db } from "@/lib/db"
import { searchTailors } from "@/lib/search"
import { PageScatter } from "@/components/doodles"
import { HugeiconsIcon } from "@hugeicons/react"
import { ChevronRightIcon, RulerIcon } from "@hugeicons/core-free-icons"

/** Category browse pages are cached and revalidated with the catalogue. */
export const revalidate = 300

export async function generateStaticParams() {
  // D-105: a database is not guaranteed at build time (Render's build
  // pipeline runs without the persistent disk attached). Returning []
  // merely skips prerendering — dynamicParams defaults to true, so every
  // slug renders (and ISR-caches) on request. With a DB present the
  // behaviour is unchanged.
  try {
    const categories = await db.category.findMany({ select: { slug: true } })
    return categories.map((c) => ({ slug: c.slug }))
  } catch (err) {
    console.warn(
      "[categories] prerender skipped — database unavailable at build time:",
      (err as Error).message,
    )
    return []
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>
}): Promise<Metadata> {
  const { slug } = await params
  const category = await db.category.findUnique({ where: { slug }, select: { name: true } })
  if (!category) return { title: "Category not found" }
  return {
    title: `${category.name} tailors`,
    description: `Verified tailors for ${category.name.toLowerCase()} — compare prices, turnaround and ratings, pay safely into escrow.`,
    alternates: { canonical: `/categories/${slug}` },
  }
}

/**
 * /categories/[slug] (spec Section 2): browse tailors in a category.
 * The same engine as /search with the category pre-applied; a CTA hands
 * off to the full filter experience.
 */
export default async function CategoryPage({
  params,
}: {
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params

  const [category, result] = await Promise.all([
    db.category.findUnique({
      where: { slug },
      select: { id: true, name: true, slug: true, measurementFields: true },
    }),
    searchTailors({ categorySlug: slug, limit: 24 }),
  ])
  if (!category) notFound()

  const fields = (category.measurementFields as string[]) ?? []

  return (
    <div className="relative mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6">
      <PageScatter />
      <nav aria-label="Breadcrumb" className="mb-4">
        <ol className="flex flex-wrap items-center gap-1 text-small text-muted-foreground">
          <li>
            <Link href="/" className="underline-offset-4 hover:underline">
              Home
            </Link>
          </li>
          <HugeiconsIcon icon={ChevronRightIcon} className="size-3.5" aria-hidden="true" />
          <li>
            <Link href="/search" className="underline-offset-4 hover:underline">
              Categories
            </Link>
          </li>
          <HugeiconsIcon icon={ChevronRightIcon} className="size-3.5" aria-hidden="true" />
          <li aria-current="page" className="text-foreground">
            {category.name}
          </li>
        </ol>
      </nav>

      <header className="mb-8 flex flex-col gap-4 border-b border-border pb-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <h1 className="font-display text-display font-semibold text-foreground">
              {category.name}
            </h1>
            <p className="max-w-xl text-body text-muted-foreground">
              Verified tailors for {category.name.toLowerCase()}. Every order is
              paid into escrow and released only when you approve the work.
            </p>
          </div>
          <Button variant="secondary" asChild>
            <Link href={`/search?cat=${category.slug}`}>Filter &amp; sort these results</Link>
          </Button>
        </div>
        {fields.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-muted-foreground">
            <HugeiconsIcon icon={RulerIcon} className="size-4 shrink-0 text-accent-text" aria-hidden="true" />
            <span className="font-medium text-foreground">What we&apos;ll measure:</span>
            {fields.map((field) => measurementLabel(field)).map((label, i) => (
              <span key={label} className="flex items-center gap-2">
                {i > 0 && <span aria-hidden="true">·</span>}
                {label}
              </span>
            ))}
          </p>
        )}
      </header>

      {result.hits.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed border-border bg-surface px-6 py-16 text-center">
          <h2 className="font-display text-h3 font-semibold text-foreground">
            No tailors here yet
          </h2>
          <p className="max-w-md text-small text-muted-foreground">
            New tailors join every week. In the meantime, browse everything else —
            or tell us what you need made.
          </p>
          <Button asChild>
            <Link href="/search">Browse all tailors</Link>
          </Button>
        </div>
      ) : (
        <>
          {/* Keeps h1 → h2 → card-h3 order valid (Step 16 a11y). */}
          <h2 className="sr-only">Tailors in {category.name}</h2>
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            {result.hits.map((hit, i) => (
              <li key={hit.id}>
                <TailorCard tailor={hit} priority={i < 3} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
