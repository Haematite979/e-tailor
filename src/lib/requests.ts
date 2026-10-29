/**
 * Custom request board (post-spec feature, Phase 2 "job board/bidding" —
 * D-112).
 *
 * A customer posts a brief; tailors whose categories match bid on it; the
 * customer awards ONE bid. The award converts the request into the
 * STANDARD order machinery at the bid's price — the order lands in
 * REQUESTED and the tailor's existing accept path (capacity check,
 * delivery fee, due date, SLA) takes over from there. Money never moves
 * on the board: the converted order's escrow flow carries it.
 *
 * Trust rules (mirroring the Step 8/10 discipline):
 * - bounds live here so the actions, the UI copy and the verification
 *   suite can never disagree
 * - the conversion is ONE function taking a transaction client — the
 *   award action wraps it with the conditional request flip, audit and
 *   notifications, so a half-converted award is impossible
 * - the synthetic listing created for the converted OrderItem is
 *   inactive (never searchable) and titled from the brief — it exists so
 *   every downstream order surface (receipts, milestones, disputes,
 *   reviews) keeps its invariants (OrderItem.listingId is required)
 * - the brief's inspiration photos land on OrderItem.refImages — which
 *   settles the Step 10/11 open question about where reference images go
 */
import type { Prisma } from "@prisma/client"

import { formatOrderNumber } from "@/lib/format"
import { slugify } from "@/lib/slug"

type Tx = Prisma.TransactionClient

// ---------------------------------------------------------------------------
// Bounds (single source of truth — actions, UI copy and the suite read these)
// ---------------------------------------------------------------------------

export const REQUEST_TITLE_MIN = 6
export const REQUEST_TITLE_MAX = 80
export const REQUEST_DESC_MIN = 20
export const REQUEST_DESC_MAX = 2000
export const REQUEST_NOTE_MAX = 500
export const MAX_REF_IMAGES = 6
export const MAX_OPEN_REQUESTS_PER_USER = 5
export const BUDGET_MAX_MINOR = 100_000_000 // ₦1,000,000 sanity ceiling
export const BID_MIN_MINOR = 50_000 // ₦500 — below this a bid is noise
export const BID_MAX_MINOR = 100_000_000 // ₦1,000,000 sanity ceiling
export const BID_TURNAROUND_MIN = 1
export const BID_TURNAROUND_MAX = 90
export const DEADLINE_MAX_DAYS = 365

/** Brief inspiration-photo URL shape (mirrors MILESTONE_PHOTO_RE). */
export const REQUEST_IMAGE_RE = /^\/api\/files\/request\/[a-f0-9]{32}\.(jpg|png|webp)$/

/** Board auto-close window (the order-sweeps cron expires past it). */
export function requestExpiryDays(): number {
  const env = Number.parseInt(process.env.REQUEST_EXPIRY_DAYS ?? "", 10)
  return Number.isInteger(env) && env >= 3 && env <= 60 ? env : 14
}

export function requestExpiresAt(from: Date = new Date()): Date {
  return new Date(from.getTime() + requestExpiryDays() * 24 * 3600_000)
}

// ---------------------------------------------------------------------------
// Fan-out: which tailors should hear about a new brief
// ---------------------------------------------------------------------------

/**
 * ACTIVE tailors whose onboarding categories include the brief's category
 * (TailorProfile.categoryIds Json — the D-021 join-table upgrade path).
 * Capped at 100 so a viral brief can't fan out unbounded; the board itself
 * remains visible to every ACTIVE tailor regardless.
 */
export async function matchedTailorUserIds(
  db: Prisma.TransactionClient | typeof import("@/lib/db").db,
  categoryId: string,
  excludeUserId?: string,
): Promise<string[]> {
  const tailors = await db.tailorProfile.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, userId: true, categoryIds: true },
    take: 200,
  })
  return tailors
    .filter(
      (t) =>
        t.userId !== excludeUserId &&
        Array.isArray(t.categoryIds) &&
        (t.categoryIds as string[]).includes(categoryId),
    )
    .slice(0, 100)
    .map((t) => t.userId)
}

// ---------------------------------------------------------------------------
// Award conversion — the ONLY way a request becomes an order
// ---------------------------------------------------------------------------

export type ConversionOutcome =
  | { ok: true; orderId: string; orderNumber: string; listingId: string }
  | { ok: false; error: string }

/**
 * Convert an awarded bid into the standard order pipeline, inside the
 * caller's transaction:
 *
 *   synthetic inactive Listing (brief-shaped, never searchable)
 *   + Order (REQUESTED, subtotal = bid amount, measurement snapshot adopted)
 *   + OrderItem (price = bid amount, refImages = brief photos)
 *   + Quote (ACCEPTED — the bid IS the agreed quote, mirroring the
 *     counter-offer acceptance path's row semantics)
 *   + first OrderEvent narrating the board origin
 *
 * The caller owns: the conditional CustomRequest flip (OPEN → AWARDED),
 * declining the other PENDING bids, the audit row and the notifications.
 * The order deliberately stays REQUESTED — the winning tailor accepts
 * through the existing respondToOrderAction (capacity + delivery fee +
 * due date + SLA), so the board adds no second acceptance path.
 */
export async function convertAwardedRequestToOrder(
  tx: Tx,
  args: {
    requestId: string
    bidId: string
    /** Actor for the event log (the awarding customer). */
    actorId: string
  },
): Promise<ConversionOutcome> {
  const request = await tx.customRequest.findUnique({
    where: { id: args.requestId },
    select: {
      id: true,
      customerId: true,
      categoryId: true,
      title: true,
      description: true,
      budgetMinor: true,
      currency: true,
      fabricSource: true,
      refImages: true,
      measurements: true,
      status: true,
    },
  })
  if (!request) return { ok: false, error: "Unknown request." }

  const bid = await tx.bid.findUnique({
    where: { id: args.bidId },
    select: {
      id: true,
      requestId: true,
      tailorId: true,
      amountMinor: true,
      currency: true,
      turnaroundDays: true,
      note: true,
      status: true,
    },
  })
  if (!bid || bid.requestId !== request.id) {
    return { ok: false, error: "That bid doesn't belong to this request." }
  }

  const refImages = Array.isArray(request.refImages) ? (request.refImages as string[]) : []

  // --- Synthetic inactive listing (the OrderItem's anchor) ----------------
  // Slug is generated once and never re-rolled (D-026 discipline); the
  // tx-scoped probe keeps the uniqueness race inside this transaction.
  const base = slugify(`custom ${request.title}`, 40) || "custom-request"
  let slug = `${base}-${Date.now().toString(36)}`
  for (let i = 0; i < 5; i++) {
    const taken = await tx.listing.findUnique({ where: { slug }, select: { id: true } })
    if (!taken) break
    slug = `${base}-${Date.now().toString(36)}-${i + 2}`
  }

  const listing = await tx.listing.create({
    data: {
      tailorId: bid.tailorId,
      categoryId: request.categoryId,
      slug,
      title: request.title,
      description: request.description,
      media: refImages,
      basePriceMinor: bid.amountMinor,
      turnaroundDays: bid.turnaroundDays,
      revisionsIncluded: 1,
      fulfilment: ["DROPOFF", "PICKUP", "TAILOR_DELIVERY"],
      active: false, // never searchable — this is an order anchor, not a service
    },
    select: { id: true },
  })

  // --- The order ----------------------------------------------------------
  // PICKUP is the neutral hand-over default for a board conversion; the
  // tailor confirms delivery fee/due date at acceptance as usual, and the
  // parties can agree anything else in the order chat.
  const number = formatOrderNumber(Date.now())
  const order = await tx.order.create({
    data: {
      number,
      customerId: request.customerId,
      tailorId: bid.tailorId,
      status: "REQUESTED",
      measurementSnapshot: (request.measurements as Prisma.InputJsonValue) ?? null,
      subtotalMinor: bid.amountMinor,
      deliveryFeeMinor: 0,
      discountMinor: 0,
      totalMinor: bid.amountMinor,
      currency: bid.currency || request.currency || "NGN",
      fulfilment: "PICKUP",
    },
    select: { id: true, number: true },
  })

  await tx.orderItem.create({
    data: {
      orderId: order.id,
      listingId: listing.id,
      quantity: 1,
      priceMinor: bid.amountMinor,
      notes: bid.note ? `Winning bid note: ${bid.note}` : null,
      // "EITHER" means the fabric decision is still open — stored as null
      // (the field's own "unspecified" state) rather than a wrong side.
      fabricSource: request.fabricSource === "EITHER" ? null : request.fabricSource,
      refImages,
    },
  })

  await tx.quote.create({
    data: {
      orderId: order.id,
      amountMinor: bid.amountMinor,
      turnaroundDays: bid.turnaroundDays,
      note: bid.note,
      status: "ACCEPTED",
    },
  })

  await tx.orderEvent.create({
    data: {
      orderId: order.id,
      status: "REQUESTED",
      actorId: args.actorId,
      note: `Awarded from the custom request board — bid accepted (${(bid.amountMinor / 100).toLocaleString("en-NG", {
        style: "currency",
        currency: "NGN",
        maximumFractionDigits: 0,
      })}, ${bid.turnaroundDays} day${bid.turnaroundDays === 1 ? "" : "s"}). Accept to confirm the due date; the customer pays into escrow after.`,
    },
  })

  return { ok: true, orderId: order.id, orderNumber: order.number, listingId: listing.id }
}
