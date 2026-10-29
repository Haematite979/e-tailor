"use server"

/**
 * Custom request board actions (post-spec feature, D-112).
 *
 * Same trust rules as the order actions: ownership is STRUCTURAL on every
 * query (customerId / tailorId in the WHERE clause), status flips are
 * CONDITIONAL updateMany calls (concurrent callers race, the loser no-ops),
 * mutations are rate-limited per user, audit rows are written after the
 * transaction commits, and notifications fire post-commit so a provider
 * outage can never roll back a committed state change.
 *
 * The board itself never touches money — awarding a bid converts the
 * request into a standard REQUESTED order via
 * src/lib/requests.ts (convertAwardedRequestToOrder), and the tailor's
 * existing accept path (capacity, delivery fee, due date, SLA) takes over.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"
import type { Prisma } from "@prisma/client"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/rbac"
import { rateLimit } from "@/lib/rate-limit"
import {
  BID_MAX_MINOR,
  BID_MIN_MINOR,
  BID_TURNAROUND_MAX,
  BID_TURNAROUND_MIN,
  DEADLINE_MAX_DAYS,
  MAX_OPEN_REQUESTS_PER_USER,
  MAX_REF_IMAGES,
  REQUEST_DESC_MAX,
  REQUEST_DESC_MIN,
  REQUEST_IMAGE_RE,
  REQUEST_NOTE_MAX,
  REQUEST_TITLE_MAX,
  REQUEST_TITLE_MIN,
  BUDGET_MAX_MINOR,
  convertAwardedRequestToOrder,
  matchedTailorUserIds,
  requestExpiresAt,
} from "@/lib/requests"
import { notifyOrderEvent, notifyUser } from "@/lib/notify"
import { formatMoney } from "@/lib/format"

export type ActionResult = { ok: true } | { ok: false; error: string }

function revalidateRequest(requestId?: string) {
  revalidatePath("/requests")
  revalidatePath("/studio/requests")
  revalidatePath("/studio")
  revalidatePath("/account")
  if (requestId) {
    revalidatePath(`/requests/${requestId}`)
    revalidatePath(`/studio/requests/${requestId}`)
  }
}

// ---------------------------------------------------------------------------
// Shared schemas
// ---------------------------------------------------------------------------

const refImagesSchema = z
  .array(z.string().regex(REQUEST_IMAGE_RE, "One of the photos isn't a valid upload."))
  .max(MAX_REF_IMAGES, `Up to ${MAX_REF_IMAGES} photos per brief.`)

const briefSchema = z.object({
  title: z
    .string()
    .trim()
    .min(REQUEST_TITLE_MIN, `Give the brief a title (${REQUEST_TITLE_MIN}+ characters).`)
    .max(REQUEST_TITLE_MAX),
  description: z
    .string()
    .trim()
    .min(REQUEST_DESC_MIN, `Describe what you need made (${REQUEST_DESC_MIN}+ characters).`)
    .max(REQUEST_DESC_MAX),
  categoryId: z.string().min(6).max(40),
  budgetMinor: z.number().int().min(0).max(BUDGET_MAX_MINOR).nullable(),
  deadlineDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date picker for the deadline.")
    .nullable()
    .optional(),
  fabricSource: z.enum(["CUSTOMER", "TAILOR", "EITHER"]),
  refImages: refImagesSchema,
  // Optional measurement-profile snapshot (D-112): the CLIENT passes only
  // the profile id — the server re-reads the profile under the caller's
  // ownership and freezes the values, so a tampered payload can never
  // inject arbitrary measurement data.
  measurementProfileId: z.string().min(6).max(40).nullable().optional(),
})

/** Freezes the caller's own measurement profile into the brief's snapshot. */
async function snapshotMeasurementProfile(
  userId: string,
  profileId: string | null | undefined,
): Promise<{ ok: true; value: Prisma.InputJsonValue | undefined } | { ok: false; error: string }> {
  if (!profileId) return { ok: true, value: undefined }
  const profile = await db.measurementProfile.findFirst({
    where: { id: profileId, userId },
    select: { label: true, unit: true, data: true },
  })
  if (!profile) return { ok: false, error: "That measurement profile isn't yours anymore." }
  return {
    ok: true,
    value: {
      label: profile.label,
      unit: profile.unit,
      data: profile.data,
      sourceProfileId: profileId,
    },
  }
}

function deadlineFrom(dateStr: string | null | undefined): { ok: true; at: Date | null } | { ok: false; error: string } {
  if (!dateStr) return { ok: true, at: null }
  const at = new Date(`${dateStr}T23:59:59`)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  if (Number.isNaN(at.getTime())) return { ok: false, error: "That deadline date doesn't parse." }
  if (at.getTime() < today.getTime()) return { ok: false, error: "The deadline can't be in the past." }
  if (at.getTime() > Date.now() + DEADLINE_MAX_DAYS * 24 * 3600_000) {
    return { ok: false, error: `The deadline can't be more than ${DEADLINE_MAX_DAYS} days out.` }
  }
  return { ok: true, at }
}

// ---------------------------------------------------------------------------
// Customer: create / edit / close a brief
// ---------------------------------------------------------------------------

export type CreateRequestResult =
  | { ok: true; requestId: string }
  | { ok: false; error: string }

export async function createRequestAction(input: unknown): Promise<CreateRequestResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`request-create:${user.id}`, 5, 3600_000)
  if (!limited.ok) return { ok: false, error: "Too many briefs in a row — try again later." }

  const parsed = briefSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const { title, description, categoryId, budgetMinor, deadlineDate, fabricSource, refImages } =
    parsed.data

  const category = await db.category.findUnique({
    where: { id: categoryId },
    select: { id: true, name: true },
  })
  if (!category) return { ok: false, error: "Pick a category for the brief." }

  const deadline = deadlineFrom(deadlineDate)
  if (!deadline.ok) return { ok: false, error: deadline.error }

  const snapshot = await snapshotMeasurementProfile(user.id, parsed.data.measurementProfileId)
  if (!snapshot.ok) return { ok: false, error: snapshot.error }

  const openCount = await db.customRequest.count({
    where: { customerId: user.id, status: "OPEN" },
  })
  if (openCount >= MAX_OPEN_REQUESTS_PER_USER) {
    return {
      ok: false,
      error: `You already have ${MAX_OPEN_REQUESTS_PER_USER} open briefs — award or close one before posting another.`,
    }
  }

  const request = await db.customRequest.create({
    data: {
      customerId: user.id,
      categoryId,
      title,
      description,
      budgetMinor: budgetMinor && budgetMinor > 0 ? budgetMinor : null,
      currency: "NGN",
      deadline: deadline.at,
      fabricSource,
      refImages,
      measurements: snapshot.value,
      status: "OPEN",
      expiresAt: requestExpiresAt(),
    },
    select: { id: true },
  })

  await logAudit(user.id, "request.create", `request:${request.id}`, {
    title,
    category: category.name,
    budgetMinor,
    refImages: refImages.length,
    withMeasurements: snapshot.value != null,
  })

  // Fan out to tailors whose categories match — post-commit, best-effort.
  const recipients = await matchedTailorUserIds(db, categoryId, user.id)
  await Promise.all(
    recipients.map((userId) =>
      notifyUser({
        userId,
        type: "request.new",
        title: `New custom brief: ${title}`,
        body: `${
          budgetMinor && budgetMinor > 0 ? `Budget around ${formatMoney(budgetMinor)} · ` : ""
        }${category.name}. Bid from the board — briefs close after ${14} days.`,
        href: `/studio/requests/${request.id}`,
      }),
    ),
  )

  revalidateRequest(request.id)
  return { ok: true, requestId: request.id }
}

export async function updateRequestAction(requestId: unknown, input: unknown): Promise<ActionResult> {
  if (typeof requestId !== "string" || requestId.length < 6 || requestId.length > 40) {
    return { ok: false, error: "Unknown request." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`requestflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const parsed = briefSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const { title, description, categoryId, budgetMinor, deadlineDate, fabricSource, refImages } =
    parsed.data

  const request = await db.customRequest.findFirst({
    where: { id: requestId, customerId: user.id },
    select: { id: true, status: true },
  })
  if (!request) return { ok: false, error: "That brief isn't yours." }
  if (request.status !== "OPEN") {
    return { ok: false, error: "Only open briefs can be edited." }
  }

  const category = await db.category.findUnique({
    where: { id: categoryId },
    select: { id: true },
  })
  if (!category) return { ok: false, error: "Pick a category for the brief." }

  const deadline = deadlineFrom(deadlineDate)
  if (!deadline.ok) return { ok: false, error: deadline.error }

  const snapshot = await snapshotMeasurementProfile(user.id, parsed.data.measurementProfileId)
  if (!snapshot.ok) return { ok: false, error: snapshot.error }

  await db.customRequest.update({
    where: { id: request.id },
    data: {
      title,
      description,
      categoryId,
      budgetMinor: budgetMinor && budgetMinor > 0 ? budgetMinor : null,
      deadline: deadline.at,
      fabricSource,
      refImages,
      measurements: snapshot.value,
    },
  })

  await logAudit(user.id, "request.update", `request:${request.id}`, { title })
  revalidateRequest(request.id)
  return { ok: true }
}

export async function closeRequestAction(requestId: unknown): Promise<ActionResult> {
  if (typeof requestId !== "string" || requestId.length < 6 || requestId.length > 40) {
    return { ok: false, error: "Unknown request." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`requestflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const request = await db.customRequest.findFirst({
    where: { id: requestId, customerId: user.id },
    select: {
      id: true,
      title: true,
      status: true,
      bids: { where: { status: "PENDING" }, select: { tailor: { select: { userId: true } } } },
    },
  })
  if (!request) return { ok: false, error: "That brief isn't yours." }
  if (request.status !== "OPEN") {
    return { ok: false, error: "This brief was already closed." }
  }

  const flipped = await db.customRequest.updateMany({
    where: { id: request.id, status: "OPEN" },
    data: { status: "CLOSED" },
  })
  if (flipped.count === 0) return { ok: false, error: "This brief was already closed." }

  // No dangling "waiting" bids on a closed brief — the tailors hear it
  // directly (below) and their bid rows land in a terminal state.
  await db.bid.updateMany({
    where: { requestId: request.id, status: "PENDING" },
    data: { status: "DECLINED" },
  })

  await logAudit(user.id, "request.close", `request:${request.id}`, { title: request.title })

  await Promise.all(
    request.bids.map((b) =>
      notifyUser({
        userId: b.tailor.userId,
        type: "request.closed",
        title: `Brief closed: ${request.title}`,
        body: "The customer closed this request without awarding it. More briefs land on the board — keep an eye on it.",
        href: "/studio/requests",
      }),
    ),
  )

  revalidateRequest(request.id)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Tailor: bid / re-bid / withdraw
// ---------------------------------------------------------------------------

const bidSchema = z.object({
  amountMinor: z
    .number()
    .int()
    .min(BID_MIN_MINOR, `The minimum bid is ${formatMoney(BID_MIN_MINOR)}.`)
    .max(BID_MAX_MINOR, `The maximum bid is ${formatMoney(BID_MAX_MINOR)}.`),
  turnaroundDays: z
    .number()
    .int()
    .min(BID_TURNAROUND_MIN, "Turnaround must be at least 1 day.")
    .max(BID_TURNAROUND_MAX, `Turnaround can't exceed ${BID_TURNAROUND_MAX} days.`),
  note: z.string().trim().max(REQUEST_NOTE_MAX).optional(),
})

export async function submitBidAction(requestId: unknown, input: unknown): Promise<ActionResult> {
  if (typeof requestId !== "string" || requestId.length < 6 || requestId.length > 40) {
    return { ok: false, error: "Unknown request." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`requestflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const parsed = bidSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const { amountMinor, turnaroundDays, note } = parsed.data

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true, status: true, businessName: true },
  })
  if (!tailor || tailor.status !== "ACTIVE") {
    return { ok: false, error: "Your studio must be active to bid on briefs." }
  }

  const request = await db.customRequest.findUnique({
    where: { id: requestId },
    select: { id: true, customerId: true, title: true, status: true, expiresAt: true },
  })
  if (!request) return { ok: false, error: "That brief no longer exists." }
  if (request.customerId === user.id) {
    return { ok: false, error: "You can't bid on your own brief." }
  }
  if (request.status !== "OPEN" || request.expiresAt.getTime() <= Date.now()) {
    return { ok: false, error: "This brief is no longer open for bids." }
  }

  const existing = await db.bid.findUnique({
    where: { requestId_tailorId: { requestId: request.id, tailorId: tailor.id } },
    select: { id: true, status: true },
  })
  if (existing && (existing.status === "ACCEPTED" || existing.status === "DECLINED")) {
    return { ok: false, error: `Your bid was already ${existing.status.toLowerCase()} — it can't change now.` }
  }

  const wasEdit = existing?.status === "PENDING"
  if (existing) {
    await db.bid.update({
      where: { id: existing.id },
      data: { amountMinor, currency: "NGN", turnaroundDays, note: note || null, status: "PENDING" },
    })
  } else {
    await db.bid.create({
      data: {
        requestId: request.id,
        tailorId: tailor.id,
        amountMinor,
        currency: "NGN",
        turnaroundDays,
        note: note || null,
        status: "PENDING",
      },
    })
  }

  await logAudit(user.id, wasEdit ? "request.bid_update" : "request.bid", `request:${request.id}`, {
    amountMinor,
    turnaroundDays,
    studio: tailor.businessName,
  })

  await notifyUser({
    userId: request.customerId,
    type: "request.bid",
    title: `${wasEdit ? "Bid updated" : "New bid"} on "${request.title}"`,
    body: `${tailor.businessName} offered ${formatMoney(amountMinor)} · ${turnaroundDays} day${
      turnaroundDays === 1 ? "" : "s"
    }. Compare all bids on the brief page.`,
    href: `/requests/${request.id}`,
  })

  revalidateRequest(request.id)
  return { ok: true }
}

export async function withdrawBidAction(requestId: unknown): Promise<ActionResult> {
  if (typeof requestId !== "string" || requestId.length < 6 || requestId.length > 40) {
    return { ok: false, error: "Unknown request." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`requestflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true },
  })
  if (!tailor) return { ok: false, error: "Only tailors can withdraw bids." }

  const bid = await db.bid.findUnique({
    where: { requestId_tailorId: { requestId, tailorId: tailor.id } },
    select: { id: true, status: true },
  })
  if (!bid) return { ok: false, error: "You haven't bid on this brief." }
  if (bid.status !== "PENDING") {
    return { ok: false, error: "Only a waiting bid can be withdrawn." }
  }

  const flipped = await db.bid.updateMany({
    where: { id: bid.id, status: "PENDING" },
    data: { status: "WITHDRAWN" },
  })
  if (flipped.count === 0) return { ok: false, error: "The bid just changed — reload." }

  await logAudit(user.id, "request.bid_withdraw", `request:${requestId}`, {})
  revalidateRequest(requestId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Customer: award a bid → converts to a standard REQUESTED order
// ---------------------------------------------------------------------------

export type AwardResult =
  | { ok: true; orderId: string; orderNumber: string }
  | { ok: false; error: string }

export async function awardBidAction(requestId: unknown, bidId: unknown): Promise<AwardResult> {
  if (typeof requestId !== "string" || requestId.length < 6 || requestId.length > 40) {
    return { ok: false, error: "Unknown request." }
  }
  if (typeof bidId !== "string" || bidId.length < 6 || bidId.length > 40) {
    return { ok: false, error: "Unknown bid." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`requestflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  // Pre-checks for honest copy; the transaction re-derives everything.
  const request = await db.customRequest.findFirst({
    where: { id: requestId, customerId: user.id },
    select: { id: true, title: true, status: true },
  })
  if (!request) return { ok: false, error: "That brief isn't yours." }
  if (request.status !== "OPEN") {
    return { ok: false, error: "This brief was already awarded or closed." }
  }

  let created: { orderId: string; orderNumber: string; requestTitle: string } | null = null
  let losers: { userId: string; studio: string }[] = []
  for (let attempt = 0; attempt < 3 && !created; attempt++) {
    try {
      const outcome = await db.$transaction(async (tx) => {
        const req = await tx.customRequest.findFirst({
          where: { id: requestId, customerId: user.id },
          select: { id: true, title: true, status: true, customerId: true },
        })
        if (!req) return { ok: false as const, error: "That brief isn't yours." }
        if (req.status !== "OPEN") {
          return { ok: false as const, error: "This brief was already awarded or closed." }
        }

        const bid = await tx.bid.findFirst({
          where: { id: bidId, requestId: req.id },
          select: {
            id: true,
            status: true,
            amountMinor: true,
            tailor: { select: { userId: true, businessName: true } },
          },
        })
        if (!bid) return { ok: false as const, error: "That bid isn't on this brief." }
        if (bid.status !== "PENDING") {
          return { ok: false as const, error: "That bid is no longer waiting — reload." }
        }

        // Reserve the request FIRST (conditional flip) so two concurrent
        // awards can't both convert; any later failure rolls the flip back.
        const reserved = await tx.customRequest.updateMany({
          where: { id: req.id, status: "OPEN" },
          data: { status: "AWARDED", awardedBidId: bid.id },
        })
        if (reserved.count === 0) {
          return { ok: false as const, error: "This brief was just awarded — reload." }
        }

        const accepted = await tx.bid.updateMany({
          where: { id: bid.id, status: "PENDING" },
          data: { status: "ACCEPTED" },
        })
        if (accepted.count === 0) {
          throw new Error("bid no longer pending")
        }

        const declined = await tx.bid.updateMany({
          where: { requestId: req.id, status: "PENDING", id: { not: bid.id } },
          data: { status: "DECLINED" },
        })

        const converted = await convertAwardedRequestToOrder(tx, {
          requestId: req.id,
          bidId: bid.id,
          actorId: user.id,
        })
        if (!converted.ok) throw new Error(converted.error)

        await tx.customRequest.update({
          where: { id: req.id },
          data: { orderId: converted.orderId },
        })

        // Losing bidders for the post-commit notification (read pre-decline
        // is impossible after the updateMany, so query by final state).
        const losingBids = await tx.bid.findMany({
          where: { requestId: req.id, status: "DECLINED" },
          select: { tailor: { select: { userId: true, businessName: true } } },
        })

        return {
          ok: true as const,
          orderId: converted.orderId,
          orderNumber: converted.orderNumber,
          title: req.title,
          declinedCount: declined.count,
          losers: losingBids.map((b) => ({
            userId: b.tailor.userId,
            studio: b.tailor.businessName,
          })),
        }
      })

      if (outcome.ok) {
        created = { orderId: outcome.orderId, orderNumber: outcome.orderNumber, requestTitle: outcome.title }
        losers = outcome.losers
      } else {
        return { ok: false, error: outcome.error }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : ""
      if (msg.startsWith("bid no longer pending") || msg.startsWith("Unknown request.") || msg.startsWith("That bid")) {
        return { ok: false, error: "The board just changed — reload and try again." }
      }
      const code = (err as { code?: string }).code
      if (code === "P2002") continue // order-number collision — retry with a new one
      throw err
    }
  }
  if (!created) return { ok: false, error: "Couldn't create the order — try again." }

  await logAudit(user.id, "request.award", `request:${requestId}`, {
    bidId,
    orderId: created.orderId,
    orderNumber: created.orderNumber,
  })

  // The winner hears it as a standard new order request (their accept path
  // — capacity, delivery fee, due date, SLA — takes over from here).
  await notifyOrderEvent({
    orderId: created.orderId,
    actorId: user.id,
    type: "order.requested",
    title: `Custom brief awarded — ${created.requestTitle}`,
    body: `${created.orderNumber} — your bid was accepted. Accept the order to confirm the due date; the customer pays into escrow after that.`,
  })
  await Promise.all(
    losers.map((l) =>
      notifyUser({
        userId: l.userId,
        type: "request.not_awarded",
        title: `Your bid on "${created!.requestTitle}" wasn't chosen`,
        body: "The customer awarded the brief to another studio. Fresh briefs land on the board as customers post them.",
        href: "/studio/requests",
      }),
    ),
  )

  revalidateRequest(requestId)
  revalidatePath("/studio/orders")
  revalidatePath("/account/orders")
  return { ok: true, orderId: created.orderId, orderNumber: created.orderNumber }
}
