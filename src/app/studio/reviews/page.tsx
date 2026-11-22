import type { Metadata } from "next"
import { db } from "@/lib/db"
import { hasRole, requireUser } from "@/lib/rbac"
import { parsePerfState } from "@/lib/performance"
import { ReviewCard } from "@/components/reviews/review-card"
import { ReplyForm } from "@/components/reviews/reply-form"
import { ForbiddenCard } from "@/components/forbidden-card"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { HugeiconsIcon } from "@hugeicons/react"
import { Alert01Icon, ShieldCheckIcon, StarIcon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Reviews" }

/**
 * Studio reviews (Step 12, spec 2/3.8): every review on this tailor's
 * orders, the aggregate metrics customers see, and the one-reply slot.
 * The performance-warning banner surfaces the escalation state honestly.
 */
export default async function StudioReviewsPage() {
  const user = await requireUser("/studio/reviews")

  if (!hasRole(user, "TAILOR")) {
    return <ForbiddenCard area="studio reviews" homeHref="/studio/onboarding" homeLabel="Become a tailor" />
  }

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: {
      id: true,
      status: true,
      ratingAvg: true,
      ratingCount: true,
      completionRate: true,
      onTimeRate: true,
      responseMinutesAvg: true,
      disputeRate: true,
      perfState: true,
    },
  })

  if (!tailor) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-16 text-center sm:px-6">
        <h1 className="font-display text-h3">Studio not set up yet</h1>
        <p className="mt-2 text-body text-muted-foreground">
          Finish the onboarding wizard — reviews arrive once you complete orders.
        </p>
      </div>
    )
  }

  const reviews = await db.review.findMany({
    where: { order: { tailorId: tailor.id } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      rating: true,
      fit: true,
      quality: true,
      communication: true,
      timeliness: true,
      body: true,
      photos: true,
      tailorReply: true,
      createdAt: true,
      order: {
        select: { number: true, customer: { select: { name: true } } },
      },
    },
  })

  const perf = parsePerfState(tailor.perfState)

  const metrics: { label: string; value: string }[] = [
    {
      label: "Rating",
      value:
        tailor.ratingCount > 0
          ? `${tailor.ratingAvg.toFixed(1)} · ${tailor.ratingCount}`
          : "No reviews yet",
    },
    {
      label: "Completion",
      value:
        tailor.completionRate != null
          ? `${Math.round(tailor.completionRate * 100)}%`
          : "No finished orders yet",
    },
    {
      label: "On time",
      value:
        tailor.onTimeRate != null
          ? `${Math.round(tailor.onTimeRate * 100)}%`
          : "No deliveries yet",
    },
    {
      label: "Replies in",
      value:
        tailor.responseMinutesAvg != null
          ? `~${tailor.responseMinutesAvg} min`
          : "No responses yet",
    },
    {
      label: "Disputes",
      value: tailor.disputeRate != null ? `${Math.round(tailor.disputeRate * 100)}%` : "None",
    },
  ]

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Reviews &amp; performance</h1>
        <p className="text-body text-muted-foreground">
          What customers say about completed orders, and the numbers the
          platform uses to rank and trust your studio.
        </p>
      </header>

      {perf.ladder === "WARNED" && tailor.status === "ACTIVE" ? (
        <div
          className="flex items-start gap-3 rounded-md border border-warning/40 bg-warning/10 p-4"
          role="alert"
        >
          <HugeiconsIcon icon={Alert01Icon} className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
          <div className="text-small">
            <p className="font-semibold text-foreground">Performance warning</p>
            <p className="text-muted-foreground">
              Your recent numbers are below the platform&apos;s thresholds
              {perf.violations?.length ? ` (${perf.violations.join("; ")})` : ""}. Improve them
              within the warning window or the studio is suspended from search.
              Your live numbers are shown below.
            </p>
          </div>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>How customers see you</CardTitle>
          <CardDescription>
            Recomputed from real orders — no manual overrides.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          {metrics.map((m) => (
            <div key={m.label} className="flex flex-col gap-1">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">{m.label}</p>
              <p className="tnum flex items-center gap-1.5 font-display text-h3">
                {m.label === "Rating" && tailor.ratingCount > 0 ? (
                  <HugeiconsIcon icon={StarIcon} className="size-4 shrink-0 fill-warning text-warning" aria-hidden="true" />
                ) : null}
                {m.value}
              </p>
            </div>
          ))}
        </CardContent>
      </Card>

      {reviews.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-surface-2 p-10 text-center">
          <p className="font-display text-h3">No reviews yet</p>
          <p className="mt-1 text-small text-muted-foreground">
            Reviews unlock when customers confirm delivery on completed
            orders — keep delivering on time and they&apos;ll stack up.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {reviews.map((review) => (
            <div key={review.id} className="flex flex-col gap-3">
              <ReviewCard
                review={{
                  ...review,
                  photos: Array.isArray(review.photos) ? (review.photos as string[]) : [],
                  authorName: review.order.customer.name,
                  orderNumber: review.order.number,
                }}
              />
              <div className="rounded-lg border border-border bg-surface-2/50 p-4">
                <div className="flex flex-col gap-3">
                  {review.tailorReply ? (
                    <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      <HugeiconsIcon icon={ShieldCheckIcon} className="size-3.5" aria-hidden="true" />
                      Your public reply
                    </p>
                  ) : (
                    <p className="text-xs uppercase tracking-wide text-muted-foreground">
                      No reply yet — replies are public on your storefront
                    </p>
                  )}
                  <ReplyForm reviewId={review.id} existingReply={review.tailorReply} />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
