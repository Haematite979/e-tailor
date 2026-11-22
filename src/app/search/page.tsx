import type { Metadata } from "next"
import Link from "next/link"
import { TailorCard } from "@/components/tailor-card"
import { SearchBar } from "@/components/search/search-bar"
import { LoadMore, SearchControls } from "@/components/search/search-controls"
import { Button } from "@/components/ui/button"
import { db } from "@/lib/db"
import { getCategoriesWithCounts } from "@/lib/queries"
import { getCurrentUser } from "@/lib/rbac"
import { parseSearchQuery } from "@/lib/search-params"
import { searchTailors } from "@/lib/search"
import { PageScatter } from "@/components/doodles"
import { HugeiconsIcon } from "@hugeicons/react"
import { ChevronRightIcon, SearchXIcon } from "@hugeicons/core-free-icons"

type RawParams = Record<string, string | string[] | undefined>

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<RawParams>
}): Promise<Metadata> {
  const params = await searchParams
  const q = typeof params.q === "string" ? params.q : undefined
  return {
    title: q ? `“${q}” — search` : "Browse tailors",
    description: q
      ? `Verified tailors matching “${q}” — compare prices, turnaround and ratings, pay safely into escrow.`
      : "Browse verified tailors across Nigeria. Filter by category, price, rating, distance and turnaround. Pay safely into escrow.",
    /* Every filter permutation canonicalises to the clean browse URL so
       crawlers don't index an unbounded query space (spec Section 15). */
    alternates: { canonical: "/search" },
  }
}

/**
 * /search — results with filters (spec Section 2). The page is fully
 * URL-driven (shareable, SEO-crawlable); the client shell layers the
 * flash-free update pattern (Section 11) on top of server rendering.
 */
export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<RawParams>
}) {
  const raw = await searchParams
  const parsed = parseSearchQuery(
    new URLSearchParams(
      Object.entries(raw).flatMap(([k, v]) =>
        v === undefined ? [] : Array.isArray(v) ? v.map((x) => [k, x] as [string, string]) : [[k, v] as [string, string]],
      ),
    ),
  )

  const [categories, result, user] = await Promise.all([
    getCategoriesWithCounts(),
    searchTailors({ ...parsed, limit: parsed.show }),
    getCurrentUser(),
  ])

  // Saved states for the visible cards (one query, not N).
  const savedIds = new Set<string>()
  if (user && result.hits.length > 0) {
    const rows = await db.favorite.findMany({
      where: { userId: user.id, tailorId: { in: result.hits.map((h) => h.id) } },
      select: { tailorId: true },
    })
    for (const row of rows) if (row.tailorId) savedIds.add(row.tailorId)
  }

  const q = parsed.q?.trim()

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
          <li aria-current="page" className="text-foreground">
            {q ? `Search: ${q}` : "Browse tailors"}
          </li>
        </ol>
      </nav>

      <header className="mb-6 flex flex-col gap-4">
        <h1 className="font-display text-h1 font-semibold text-foreground">
          {q ? (
            <>
              Results for “<span className="text-accent-text">{q}</span>”
            </>
          ) : (
            "Browse tailors"
          )}
        </h1>
        <SearchBar variant="page" initialQ={q ?? ""} className="max-w-xl" />
      </header>

      <SearchControls
        categories={categories.map((c) => ({ slug: c.slug, name: c.name, count: c.listingCount }))}
        total={result.total}
      >
        {/* Keeps h1 → h2 → card-h3 order valid before the results grid
            (Step 16 a11y; the empty state already carries its own h2). */}
        {result.hits.length > 0 ? <h2 className="sr-only">Results</h2> : null}
        {result.hits.length === 0 ? (
          <EmptyState q={q} />
        ) : (
          <ul className="grid grid-cols-2 gap-4 lg:grid-cols-3">
            {result.hits.map((hit, i) => (
              <li key={hit.id}>
                <TailorCard tailor={hit} priority={i < 3} initialSaved={savedIds.has(hit.id)} />
              </li>
            ))}
          </ul>
        )}
        <LoadMore showing={result.showing} total={result.total} />
      </SearchControls>
    </div>
  )
}

function EmptyState({ q }: { q?: string }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed border-border bg-surface px-6 py-16 text-center">
      <span className="inline-flex size-14 items-center justify-center rounded-full bg-surface-2">
        <HugeiconsIcon icon={SearchXIcon} className="size-7 text-muted-foreground" aria-hidden="true" />
      </span>
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-h3 font-semibold text-foreground">
          {q ? `No tailors match “${q}”` : "No tailors match these filters"}
        </h2>
        <p className="max-w-md text-small text-muted-foreground">
          {q
            ? "Check the spelling, try a broader word (e.g. “dress”), or clear the filters — new tailors join every week."
            : "Try widening the price range or distance, or clear a filter or two."}
        </p>
      </div>
      <Button variant="secondary" asChild>
        <Link href="/search">Clear filters &amp; browse all</Link>
      </Button>
      <Button variant="ghost" asChild>
        <Link href="/requests/new">Or post a custom request — let tailors come to you</Link>
      </Button>
    </div>
  )
}
