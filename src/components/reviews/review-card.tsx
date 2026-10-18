/**
 * Read-only review card — shared by the customer order page, the public
 * storefront tab and the studio reviews page (Step 12, spec 3.8).
 * Server component: no interactivity beyond links + the optional report
 * affordance (Step 15, storefront only).
 */
import { ReportReviewButton } from "@/components/reviews/report-review-button"
import { StarRating } from "@/components/reviews/star-rating"

export type ReviewCardData = {
  id: string
  rating: number
  fit: number
  quality: number
  communication: number
  timeliness: number
  body: string
  photos: string[]
  tailorReply: string | null
  createdAt: Date | string
  authorName: string | null
  orderNumber: string
}

/** "Amaka O." — first name + initial, enough context without doxxing. */
export function reviewAuthorLabel(name: string | null): string {
  if (!name) return "Verified customer"
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0]
  return `${parts[0]} ${parts[parts.length - 1].charAt(0).toUpperCase()}.`
}

const SUBS: { key: "fit" | "quality" | "communication" | "timeliness"; label: string }[] = [
  { key: "fit", label: "Fit" },
  { key: "quality", label: "Quality" },
  { key: "communication", label: "Comm" },
  { key: "timeliness", label: "Time" },
]

export function ReviewCard({
  review,
  compact = false,
  reportable = false,
}: {
  review: ReviewCardData
  compact?: boolean
  /** Storefront only — shows the quiet report affordance. */
  reportable?: boolean
}) {
  const created = new Date(review.createdAt)
  const dateLabel = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(created)
  const photos = Array.isArray(review.photos) ? review.photos : []

  return (
    <article className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 sm:p-5">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StarRating value={review.rating} />
        <span className="text-small font-semibold text-foreground">
          {reviewAuthorLabel(review.authorName)}
        </span>
        <span className="text-small text-muted-foreground">· {dateLabel}</span>
        <span className="tnum ml-auto text-xs text-muted-foreground">{review.orderNumber}</span>
        {reportable ? <ReportReviewButton reviewId={review.id} /> : null}
      </header>

      <p className={`text-body text-foreground ${compact ? "" : "max-w-3xl"}`}>{review.body}</p>

      <dl className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Sub-scores">
        {SUBS.map((s) => (
          <div key={s.key} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <dt>{s.label}</dt>
            <dd className="tnum font-medium text-foreground">{review[s.key]}/5</dd>
          </div>
        ))}
      </dl>

      {photos.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {photos.slice(0, 4).map((url) => (
            <li key={url}>
              {/* Public review photos (kind=review) — immutable, unsigned. */}
              <img
                src={url}
                alt="Photo from the reviewed order"
                loading="lazy"
                className="size-16 rounded-md border border-border object-cover sm:size-20"
              />
            </li>
          ))}
        </ul>
      ) : null}

      {review.tailorReply ? (
        <div className="rounded-md border-l-2 border-accent bg-surface-2 p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Tailor&apos;s reply
          </p>
          <p className="mt-1 text-small text-foreground">{review.tailorReply}</p>
        </div>
      ) : null}
    </article>
  )
}
