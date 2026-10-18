"use server"

/**
 * Review actions (Step 12, spec 3.8).
 *
 * Trust rules, following the Step 10/11 precedents:
 * - eligibility is STRUCTURAL: "COMPLETED + owned by me + no review yet"
 *   lives in the WHERE clause of the same query that finds the order —
 *   a non-eligible caller simply finds nothing
 * - Review.orderId is @unique, so even a race between two tabs collapses
 *   into one row (P2002 caught and answered honestly)
 * - the tailor reply verifies the review belongs to an order of THIS
 *   tailor's profile in the WHERE clause
 * - photos must be /api/files/review/… names the upload route minted
 *   (unguessable 32-hex); stale/orphaned files are harmless by design
 * - no customer edit/delete: reviews are the trust fabric, and the spec
 *   routes moderation through admin (Step 15). The tailor reply is
 *   editable — a typo in your livelihood shouldn't be permanent — but
 *   the customer is only notified on the FIRST post
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/rbac"
import { rateLimit } from "@/lib/rate-limit"
import { recomputeTailorMetrics } from "@/lib/performance"
import { notifyOrderEvent } from "@/lib/notify"

export type ActionResult = { ok: true } | { ok: false; error: string }

const REVIEW_PHOTO_RE = /^\/api\/files\/review\/[a-f0-9]{32}\.(jpg|png|webp)$/

const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  fit: z.number().int().min(1).max(5),
  quality: z.number().int().min(1).max(5),
  communication: z.number().int().min(1).max(5),
  timeliness: z.number().int().min(1).max(5),
  body: z.string().trim().min(10, "Share a few words — at least 10 characters.").max(2000),
  photos: z.array(z.string().regex(REVIEW_PHOTO_RE)).max(4).default([]),
})

function revalidateTailorPages(orderId: string, tailorSlug: string | null) {
  revalidatePath(`/account/orders/${orderId}`)
  revalidatePath(`/account/orders`)
  if (tailorSlug) revalidatePath(`/tailors/${tailorSlug}`)
  revalidatePath(`/studio/reviews`)
  revalidatePath(`/studio`)
}

// ---------------------------------------------------------------------------
// Customer: submit the review for a COMPLETED order
// ---------------------------------------------------------------------------

export async function submitReviewAction(orderId: unknown, input: unknown): Promise<ActionResult> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`review:${user.id}`, 5, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many attempts — wait a minute." }

  const parsed = reviewSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const data = parsed.data

  try {
    const outcome = await db.$transaction(async (tx) => {
      // Structural eligibility: my order, COMPLETED, not yet reviewed.
      const order = await tx.order.findFirst({
        where: {
          id: orderId,
          customerId: user.id,
          status: "COMPLETED",
          review: null,
        },
        select: {
          id: true,
          number: true,
          tailorId: true,
          tailor: { select: { slug: true, businessName: true, userId: true } },
        },
      })
      if (!order) {
        return { ok: false as const, error: "Only completed orders without a review can be reviewed." }
      }

      await tx.review.create({
        data: {
          orderId: order.id,
          rating: data.rating,
          fit: data.fit,
          quality: data.quality,
          communication: data.communication,
          timeliness: data.timeliness,
          body: data.body,
          photos: data.photos,
        },
      })

      const metrics = await recomputeTailorMetrics(order.tailorId, tx)
      return { ok: true as const, order, metrics }
    })

    if (!outcome.ok) return outcome

    await logAudit(user.id, "review.submit", `order:${orderId}`, {
      rating: data.rating,
      photos: data.photos.length,
    })
    await notifyOrderEvent({
      orderId,
      actorId: user.id,
      type: "review.received",
      title: `New review — ${outcome.order.number} (${data.rating}★)`,
      body: `${user.name ?? "A customer"} reviewed their completed order: “${data.body.slice(0, 120)}${data.body.length > 120 ? "…" : ""}” Reply from Studio → Reviews.`,
    })
    revalidateTailorPages(orderId, outcome.order.tailor.slug)
    return { ok: true }
  } catch (err) {
    // P2002 = the unique orderId collapsed a double-submit race.
    if (
      err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
    ) {
      return { ok: false, error: "This order was already reviewed." }
    }
    console.error("[reviews] submit failed", err)
    return { ok: false, error: "Something went wrong — try again." }
  }
}

// ---------------------------------------------------------------------------
// Tailor: reply to a review (once; editable afterwards)
// ---------------------------------------------------------------------------

const replySchema = z.object({
  reply: z.string().trim().min(2, "Write a short reply.").max(1000),
})

export async function replyToReviewAction(reviewId: unknown, input: unknown): Promise<ActionResult> {
  if (typeof reviewId !== "string" || reviewId.length < 6 || reviewId.length > 40) {
    return { ok: false, error: "Unknown review." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`reviewreply:${user.id}`, 10, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many attempts — wait a minute." }

  const parsed = replySchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const { reply } = parsed.data

  const outcome = await db.$transaction(async (tx) => {
    // Structural ownership: the review must sit on an order of THIS
    // user's tailor profile.
    const review = await tx.review.findFirst({
      where: { id: reviewId, order: { tailor: { userId: user.id } } },
      select: {
        id: true,
        tailorReply: true,
        order: {
          select: {
            id: true,
            number: true,
            customerId: true,
            tailorId: true,
            tailor: { select: { slug: true } },
          },
        },
      },
    })
    if (!review) return { ok: false as const, error: "That review isn't on your orders." }

    const isFirst = review.tailorReply == null
    await tx.review.update({
      where: { id: review.id },
      data: { tailorReply: reply },
    })
    return { ok: true as const, isFirst, order: review.order }
  })

  if (!outcome.ok) return outcome

  await logAudit(user.id, "review.reply", `review:${reviewId}`, {
    first: outcome.isFirst,
    order: outcome.order.number,
  })
  if (outcome.isFirst) {
    await notifyOrderEvent({
      orderId: outcome.order.id,
      actorId: user.id,
      type: "review.reply_posted",
      title: `${outcome.order.number}: the tailor replied to your review`,
      body: reply,
    })
  }
  revalidateTailorPages(outcome.order.id, outcome.order.tailor.slug)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Report (Step 15, D-082) — the storefront's quiet flag affordance.
// The audit log IS the report store (review.reported rows surface in
// /admin/flags and the reviews console's reported-first ordering); no
// new table for a one-bit signal at v1 scale.
// ---------------------------------------------------------------------------

export async function reportReviewAction(reviewId: unknown, reason: unknown): Promise<ActionResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }
  if (typeof reviewId !== "string" || reviewId.length < 6 || reviewId.length > 40) {
    return { ok: false, error: "Unknown review." }
  }
  const note = typeof reason === "string" ? reason.trim().slice(0, 300) : ""
  if (note.length < 3) return { ok: false, error: "Say what's wrong (min 3 characters)." }

  const limited = rateLimit(`review-report:${user.id}`, 5, 60_000)
  if (!limited.ok) {
    return { ok: false, error: `Too many reports — retry in ${limited.retryAfterSec}s.` }
  }

  const review = await db.review.findUnique({
    where: { id: reviewId },
    select: { id: true, orderId: true, order: { select: { number: true } } },
  })
  if (!review) return { ok: false, error: "Review not found." }

  await logAudit(user.id, "review.reported", `review:${review.id}`, {
    orderNumber: review.order.number,
    reason: note,
  })
  return { ok: true }
}
