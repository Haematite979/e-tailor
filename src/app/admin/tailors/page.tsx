import type { Metadata } from "next"
import Link from "next/link"

import { TailorStatusButtons } from "@/components/admin/moderation/moderation-buttons"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatRating } from "@/lib/format"

export const metadata: Metadata = { title: "Tailors — Admin" }
export const dynamic = "force-dynamic"

/**
 * Tailors console (Step 15): every studio with its trust metrics and
 * commission override, plus the suspend/restore lever (the Step 12 debt
 * — un-suspension had no path). Status split via tabs.
 */
export default async function AdminTailorsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>
}) {
  const sp = await searchParams
  const status =
    typeof sp.status === "string" &&
    ["ACTIVE", "SUSPENDED", "PENDING_REVIEW", "DRAFT", "REJECTED"].includes(sp.status)
      ? sp.status
      : "ALL"

  const [tailors, counts] = await Promise.all([
    db.tailorProfile.findMany({
      where: status === "ALL" ? {} : { status: status as "ACTIVE" },
      orderBy: { createdAt: "desc" },
      take: 60,
      select: {
        id: true,
        businessName: true,
        slug: true,
        status: true,
        commissionBps: true,
        ratingAvg: true,
        ratingCount: true,
        completionRate: true,
        disputeRate: true,
        verifiedAt: true,
        createdAt: true,
        user: { select: { name: true, phone: true, email: true } },
        _count: { select: { orders: true, listings: true } },
      },
    }),
    db.tailorProfile.groupBy({ by: ["status"], _count: { _all: true } }),
  ])

  const countFor = (s: string) => counts.find((c) => c.status === s)?._count._all ?? 0

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Tailors</h1>
        <p className="text-body text-muted-foreground">
          Studios, trust metrics and commission overrides. Suspension needs a
          reason; the studio is always told why.
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        {(["ALL", "ACTIVE", "SUSPENDED", "PENDING_REVIEW", "DRAFT", "REJECTED"] as const).map((s) => {
          const active = status === s
          return (
            <Link
              key={s}
              href={`/admin/tailors${s === "ALL" ? "" : `?status=${s}`}`}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-small focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                active
                  ? "border-accent bg-accent text-accent-contrast"
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {s === "ALL" ? "All" : s.replace(/_/g, " ").toLowerCase()}
              <span className="tnum font-semibold">{countFor(s)}</span>
            </Link>
          )
        })}
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>{tailors.length} studios</CardTitle>
          <CardDescription>
            Commission overrides live in <Link href="/admin/fees" className="text-accent-text underline-offset-4 hover:underline">Fees</Link>.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {tailors.length === 0 ? (
            <p className="py-6 text-center text-small text-muted-foreground">No studios match.</p>
          ) : (
            tailors.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="flex flex-wrap items-center gap-2 text-small font-medium text-foreground">
                    <Link
                      href={`/tailors/${t.slug}`}
                      className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {t.businessName}
                    </Link>
                    <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted-foreground">
                      {t.status.replace(/_/g, " ").toLowerCase()}
                    </span>
                    {t.verifiedAt ? (
                      <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs text-success">verified</span>
                    ) : null}
                  </p>
                  <p className="truncate text-small text-muted-foreground">
                    {t.user.name ?? t.user.phone} · {t._count.orders} order
                    {t._count.orders === 1 ? "" : "s"} · {t._count.listings} listing
                    {t._count.listings === 1 ? "" : "s"} · ★ {formatRating(t.ratingAvg)} (
                    {t.ratingCount})
                    {t.completionRate !== null ? ` · completion ${(t.completionRate * 100).toFixed(0)}%` : ""}
                    {t.disputeRate !== null ? ` · disputes ${(t.disputeRate * 100).toFixed(0)}%` : ""}
                    {t.commissionBps !== null ? ` · override ${(t.commissionBps / 100).toFixed(1)}%` : ""}
                  </p>
                </div>
                <TailorStatusButtons tailorId={t.id} status={t.status} />
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}
