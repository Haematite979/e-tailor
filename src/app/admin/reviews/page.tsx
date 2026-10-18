import type { Metadata } from "next"
import Link from "next/link"

import { ReviewModerationButtons } from "@/components/admin/moderation/moderation-buttons"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"

export const metadata: Metadata = { title: "Reviews — Admin" }
export const dynamic = "force-dynamic"

/**
 * Review moderation (Step 15, D-082): reported-first (review.reported
 * audit rows), then pending hidden, then the rest. Hiding a review
 * (approved=false) also removes it from the tailor's rating aggregate —
 * the recompute already filters on approved (Step 12).
 */
export default async function AdminReviewsPage() {
  const now = Date.now()
  const [reviews, reports, hidden] = await Promise.all([
    db.review.findMany({
      orderBy: { createdAt: "desc" },
      take: 60,
      select: {
        id: true,
        rating: true,
        body: true,
        approved: true,
        createdAt: true,
        order: {
          select: {
            id: true,
            number: true,
            customer: { select: { name: true, phone: true } },
            tailor: { select: { businessName: true, slug: true } },
          },
        },
      },
    }),
    db.auditLog.findMany({
      where: { action: "review.reported" },
      orderBy: { createdAt: "desc" },
      select: { id: true, target: true, createdAt: true, meta: true },
    }),
    db.review.count({ where: { approved: false } }),
  ])

  const reportedIds = new Map(reports.map((r) => [r.target.replace("review:", ""), r.createdAt]))
  const reportCount = (id: string) => reports.filter((r) => r.target === `review:${id}`).length

  const sorted = [...reviews].sort((a, b) => {
    const rank = (r: (typeof reviews)[number]) =>
      reportCount(r.id) > 0 ? 0 : !r.approved ? 1 : 2
    if (rank(a) !== rank(b)) return rank(a) - rank(b)
    const ra = reportedIds.get(a.id)?.getTime() ?? 0
    const rb = reportedIds.get(b.id)?.getTime() ?? 0
    if (ra !== rb) return rb - ra
    return b.createdAt.getTime() - a.createdAt.getTime()
  })

  const recentReports = reports.slice(0, 8)

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Reviews</h1>
        <p className="text-body text-muted-foreground">
          {reports.length} report{reports.length === 1 ? "" : "s"} · {hidden} hidden. Reported
          reviews surface first; hiding one also removes it from the rating aggregate.
        </p>
      </header>

      {recentReports.length > 0 ? (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Latest reports</CardTitle>
            <CardDescription>Customers flagging storefront reviews.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col divide-y divide-border">
            {recentReports.map((r) => {
              const meta = (r.meta ?? {}) as { reason?: string; orderNumber?: string }
              return (
                <p key={r.id} className="py-2 text-small">
                  <span className="font-medium">{meta.orderNumber ?? "an order"}</span>{" "}
                  <span className="text-muted-foreground">— “{meta.reason ?? "no reason given"}”</span>{" "}
                  <span className="text-muted-foreground">
                    ({new Intl.RelativeTimeFormat("en-NG", { numeric: "auto" }).format(
                      Math.round((r.createdAt.getTime() - now) / 3600_000),
                      "hour",
                    )})
                  </span>
                </p>
              )
            })}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>{sorted.length} reviews</CardTitle>
          <CardDescription>Reported first, then hidden, then newest.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {sorted.map((review) => {
            const n = reportCount(review.id)
            return (
              <div key={review.id} className="flex flex-wrap items-start justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="flex flex-wrap items-center gap-2 text-small font-medium text-foreground">
                    <span className="tnum">{"★".repeat(review.rating)}{"☆".repeat(5 - review.rating)}</span>
                    <Link
                      href={`/tailors/${review.order.tailor.slug}`}
                      className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {review.order.tailor.businessName}
                    </Link>
                    <span className="text-muted-foreground">
                      · by {review.order.customer.name ?? review.order.customer.phone} on{" "}
                      <Link
                        href={`/admin/orders/${review.order.id}`}
                        className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        {review.order.number}
                      </Link>
                    </span>
                    {!review.approved ? (
                      <span className="rounded-full bg-danger/10 px-2 py-0.5 text-xs text-danger">hidden</span>
                    ) : null}
                    {n > 0 ? (
                      <span className="rounded-full bg-warning/10 px-2 py-0.5 text-xs text-warning">
                        {n} report{n === 1 ? "" : "s"}
                      </span>
                    ) : null}
                  </p>
                  <p className="max-w-2xl text-small text-muted-foreground">“{review.body}”</p>
                </div>
                <ReviewModerationButtons reviewId={review.id} approved={review.approved} />
              </div>
            )
          })}
        </CardContent>
      </Card>
    </div>
  )
}
