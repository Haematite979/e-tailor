import type { Metadata } from "next"
import Link from "next/link"

import { ListingModerationButtons } from "@/components/admin/moderation/moderation-buttons"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ci, db } from "@/lib/db"
import { formatMoney } from "@/lib/format"

export const metadata: Metadata = { title: "Listings — Admin" }
export const dynamic = "force-dynamic"

/**
 * Listings moderation (Step 15, D-082, spec 3.12 "Listings moderation").
 * Inactive-first split with counts; deactivate/reactivate notifies the
 * studio and audits. Search filters by title/business.
 */
export default async function AdminListingsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>
}) {
  const sp = await searchParams
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : ""

  const where = q
    ? {
        OR: [
          { title: { contains: q, ...ci() } },
          { tailor: { businessName: { contains: q, ...ci() } } },
        ],
      }
    : {}

  const [listings, active, inactive] = await Promise.all([
    db.listing.findMany({
      where,
      orderBy: [{ active: "desc" }, { createdAt: "desc" }],
      take: 60,
      select: {
        id: true,
        title: true,
        slug: true,
        active: true,
        basePriceMinor: true,
        createdAt: true,
        tailor: { select: { businessName: true, slug: true, status: true } },
        _count: { select: { orderItems: true } },
      },
    }),
    db.listing.count({ where: { ...where, active: true } }),
    db.listing.count({ where: { ...where, active: false } }),
  ])

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Listings</h1>
        <p className="text-body text-muted-foreground">
          {active} active · {inactive} deactivated. Deactivating hides a
          service from search and booking — the studio is always told why.
        </p>
      </header>

      <form action="/admin/listings" method="get" className="flex gap-2">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Title or studio…"
          aria-label="Search listings"
          className="h-9 flex-1 rounded-md border border-border bg-surface px-3 text-small text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        />
        <button
          type="submit"
          className="h-9 rounded-md border border-border px-3 text-small font-medium text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Search
        </button>
      </form>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>{listings.length} shown</CardTitle>
          <CardDescription>Deactivated first, then newest.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {listings.length === 0 ? (
            <p className="py-6 text-center text-small text-muted-foreground">No listings match.</p>
          ) : (
            listings.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="flex flex-wrap items-center gap-2 text-small font-medium text-foreground">
                    <Link
                      href={`/services/${l.slug}`}
                      className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {l.title}
                    </Link>
                    {!l.active ? (
                      <span className="rounded-full bg-danger/10 px-2 py-0.5 text-xs text-danger">deactivated</span>
                    ) : null}
                    {l.tailor.status === "SUSPENDED" ? (
                      <span className="rounded-full bg-danger/10 px-2 py-0.5 text-xs text-danger">studio suspended</span>
                    ) : null}
                  </p>
                  <p className="truncate text-small text-muted-foreground">
                    {l.tailor.businessName} · from {formatMoney(l.basePriceMinor)} ·{" "}
                    {l._count.orderItems} order item{l._count.orderItems === 1 ? "" : "s"} ·{" "}
                    {new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(l.createdAt)}
                  </p>
                </div>
                <ListingModerationButtons listingId={l.id} active={l.active} />
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}
