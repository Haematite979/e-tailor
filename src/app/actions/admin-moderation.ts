"use server"

/**
 * Admin moderation actions (Step 15, D-082, spec 3.12 "Listing and
 * review moderation, fraud flags" + the recorded debts: review
 * unapproval, tailor un-suspension).
 *
 * Rules:
 * - every action re-gates ADMIN and writes an audit row (Section 13)
 * - listing moderation NOTIFIES the tailor — silent deactivation is bad
 *   operator behaviour (the studio wonders where their traffic went)
 * - review moderation recomputes the tailor's rating aggregate (the
 *   recompute already filters on approved) and notifies the author
 * - suspend/unsuspend guard on the CURRENT status via conditional
 *   updateMany, so a double-click or a race can't flip-flop state
 */
import { revalidatePath } from "next/cache"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { requireAdminGate } from "@/lib/admin-gate"
import { rateLimit } from "@/lib/rate-limit"
import { notifyUser } from "@/lib/notify"
import { recomputeTailorMetrics } from "@/lib/performance"

export type ModerationResult = { ok: true } | { ok: false; error: string }

function idGuard(id: unknown): string | null {
  if (typeof id !== "string" || id.length < 6 || id.length > 40) return null
  return id
}

function rateLimited(key: string): string | null {
  const limited = rateLimit(key, 30, 60_000)
  return limited.ok ? null : `Too many actions — retry in ${limited.retryAfterSec}s.`
}

// ---------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------

/** Force-deactivate a listing (spam / policy). The tailor is notified. */
export async function deactivateListingAction(listingId: unknown): Promise<ModerationResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }
  const id = idGuard(listingId)
  if (!id) return { ok: false, error: "Unknown listing." }
  const limited = rateLimited(`admin-mod:${gate.userId}`)
  if (limited) return { ok: false, error: limited }

  const listing = await db.listing.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      slug: true,
      active: true,
      tailor: { select: { id: true, userId: true, businessName: true } },
    },
  })
  if (!listing) return { ok: false, error: "Listing not found." }

  const flipped = await db.listing.updateMany({
    where: { id: listing.id, active: true },
    data: { active: false },
  })
  if (flipped.count === 0) return { ok: false, error: "That listing was already deactivated." }

  await logAudit(gate.userId, "admin.listing.deactivate", `listing:${listing.id}`, {
    title: listing.title,
    tailor: listing.tailor.businessName,
  })
  await notifyUser({
    userId: listing.tailor.userId,
    type: "listing.moderated",
    title: `“${listing.title}” was deactivated`,
    body: "An administrator deactivated this listing — it no longer appears in search and can't be booked. Reply to your notification or contact support if you believe this is a mistake.",
    href: "/studio/listings",
  })

  revalidatePath("/admin/listings")
  revalidatePath("/admin")
  revalidatePath(`/services/${listing.slug}`)
  revalidatePath(`/tailors`)
  return { ok: true }
}

/** Restore a moderated listing. */
export async function reactivateListingAction(listingId: unknown): Promise<ModerationResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }
  const id = idGuard(listingId)
  if (!id) return { ok: false, error: "Unknown listing." }
  const limited = rateLimited(`admin-mod:${gate.userId}`)
  if (limited) return { ok: false, error: limited }

  const listing = await db.listing.findUnique({
    where: { id },
    select: {
      id: true,
      title: true,
      slug: true,
      tailor: { select: { userId: true, status: true } },
    },
  })
  if (!listing) return { ok: false, error: "Listing not found." }
  if (listing.tailor.status !== "ACTIVE") {
    return { ok: false, error: "The studio isn't ACTIVE — reactivate the tailor first." }
  }

  const flipped = await db.listing.updateMany({
    where: { id: listing.id, active: false },
    data: { active: true },
  })
  if (flipped.count === 0) return { ok: false, error: "That listing is already active." }

  await logAudit(gate.userId, "admin.listing.reactivate", `listing:${listing.id}`, {
    title: listing.title,
  })
  await notifyUser({
    userId: listing.tailor.userId,
    type: "listing.moderated",
    title: `“${listing.title}” is live again`,
    body: "An administrator restored this listing — it's bookable and visible in search.",
    href: "/studio/listings",
  })

  revalidatePath("/admin/listings")
  revalidatePath(`/services/${listing.slug}`)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

/** Hide a review (approved=false) — it leaves the public aggregate too. */
export async function unapproveReviewAction(reviewId: unknown, reason: unknown): Promise<ModerationResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }
  const id = idGuard(reviewId)
  if (!id) return { ok: false, error: "Unknown review." }
  const limited = rateLimited(`admin-mod:${gate.userId}`)
  if (limited) return { ok: false, error: limited }
  const note = typeof reason === "string" ? reason.trim().slice(0, 300) : ""

  const review = await db.review.findUnique({
    where: { id },
    select: {
      id: true,
      approved: true,
      rating: true,
      orderId: true,
      order: {
        select: { tailorId: true, customerId: true, number: true },
      },
    },
  })
  if (!review) return { ok: false, error: "Review not found." }

  const flipped = await db.review.updateMany({
    where: { id: review.id, approved: true },
    data: { approved: false },
  })
  if (flipped.count === 0) return { ok: false, error: "That review is already hidden." }

  // The tailor's rating aggregate loses this sample.
  await recomputeTailorMetrics(review.order.tailorId)
  await logAudit(gate.userId, "admin.review.unapprove", `review:${review.id}`, {
    orderId: review.orderId,
    rating: review.rating,
    reason: note || null,
  })
  await notifyUser({
    userId: review.order.customerId,
    type: "review.moderated",
    title: `Your review on ${review.order.number} was hidden`,
    body: note
      ? `An administrator removed your review from the storefront: “${note}” You can contact support if you believe this is a mistake.`
      : "An administrator removed your review from the storefront. You can contact support if you believe this is a mistake.",
    href: `/account/orders/${review.orderId}`,
  })

  revalidatePath("/admin/reviews")
  revalidatePath("/admin")
  return { ok: true }
}

/** Restore a hidden review. */
export async function reapproveReviewAction(reviewId: unknown): Promise<ModerationResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }
  const id = idGuard(reviewId)
  if (!id) return { ok: false, error: "Unknown review." }
  const limited = rateLimited(`admin-mod:${gate.userId}`)
  if (limited) return { ok: false, error: limited }

  const review = await db.review.findUnique({
    where: { id },
    select: { id: true, approved: true, order: { select: { tailorId: true } } },
  })
  if (!review) return { ok: false, error: "Review not found." }

  const flipped = await db.review.updateMany({
    where: { id: review.id, approved: false },
    data: { approved: true },
  })
  if (flipped.count === 0) return { ok: false, error: "That review is already public." }

  await recomputeTailorMetrics(review.order.tailorId)
  await logAudit(gate.userId, "admin.review.reapprove", `review:${review.id}`, {})

  revalidatePath("/admin/reviews")
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Tailors — suspend / restore (the Step 12 debt: un-suspension had no path)
// ---------------------------------------------------------------------------

export async function suspendTailorAction(tailorId: unknown, reason: unknown): Promise<ModerationResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }
  const id = idGuard(tailorId)
  if (!id) return { ok: false, error: "Unknown studio." }
  const limited = rateLimited(`admin-mod:${gate.userId}`)
  if (limited) return { ok: false, error: limited }
  const note = typeof reason === "string" ? reason.trim().slice(0, 300) : ""
  if (note.length < 3) return { ok: false, error: "Give the studio a reason (min 3 characters)." }

  const tailor = await db.tailorProfile.findUnique({
    where: { id },
    select: { id: true, status: true, businessName: true, userId: true },
  })
  if (!tailor) return { ok: false, error: "Studio not found." }

  const flipped = await db.tailorProfile.updateMany({
    where: { id: tailor.id, status: "ACTIVE" },
    data: { status: "SUSPENDED" },
  })
  if (flipped.count === 0) {
    return { ok: false, error: "Only an ACTIVE studio can be suspended this way." }
  }

  await logAudit(gate.userId, "admin.tailor.suspend", `tailor:${tailor.id}`, {
    businessName: tailor.businessName,
    reason: note,
  })
  await notifyUser({
    userId: tailor.userId,
    type: "tailor.status",
    title: "Your studio has been suspended",
    body: `An administrator suspended ${tailor.businessName}: “${note}” Your listings no longer appear in search and you can't take new orders. Contact support to appeal.`,
    href: "/studio",
  })

  revalidatePath("/admin/tailors")
  revalidatePath("/admin")
  revalidatePath("/tailors")
  return { ok: true }
}

export async function restoreTailorAction(tailorId: unknown): Promise<ModerationResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }
  const id = idGuard(tailorId)
  if (!id) return { ok: false, error: "Unknown studio." }
  const limited = rateLimited(`admin-mod:${gate.userId}`)
  if (limited) return { ok: false, error: limited }

  const tailor = await db.tailorProfile.findUnique({
    where: { id },
    select: { id: true, status: true, businessName: true, userId: true, verifiedAt: true },
  })
  if (!tailor) return { ok: false, error: "Studio not found." }

  const flipped = await db.tailorProfile.updateMany({
    where: { id: tailor.id, status: "SUSPENDED" },
    data: { status: "ACTIVE" },
  })
  if (flipped.count === 0) return { ok: false, error: "That studio isn't suspended." }

  await logAudit(gate.userId, "admin.tailor.restore", `tailor:${tailor.id}`, {
    businessName: tailor.businessName,
  })
  await notifyUser({
    userId: tailor.userId,
    type: "tailor.status",
    title: "Your studio is active again",
    body: `${tailor.businessName} has been restored — your listings are visible in search and you can take orders again.`,
    href: "/studio",
  })

  revalidatePath("/admin/tailors")
  revalidatePath("/tailors")
  return { ok: true }
}
