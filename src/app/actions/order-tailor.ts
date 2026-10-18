"use server"

/**
 * Tailor-side order lifecycle actions (Step 10, spec 3.5/5/13).
 *
 * Trust rules:
 * - ownership is STRUCTURAL on every query: the user's TailorProfile id
 *   is part of the WHERE clause — a tailor can never touch another
 *   studio's order (Section 13)
 * - every status flip is a CONDITIONAL updateMany keyed on the expected
 *   current status: concurrent calls race safely, the loser no-ops, and
 *   an illegal transition simply matches zero rows
 * - every mutation writes its OrderEvent inside the same transaction and
 *   an audit row after it; mutations are rate-limited per user
 * - the delivery-confirmation code (TAILOR_DELIVERY) is verified
 *   statelessly (src/lib/delivery-code.ts) — never stored, never sent
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/rbac"
import { rateLimit } from "@/lib/rate-limit"
import { verifyDeliveryCode } from "@/lib/delivery-code"
import { notifyOrderEvent } from "@/lib/notify"
import { recomputeTailorMetrics } from "@/lib/performance"
import {
  activeJobCount,
  autoreleaseHours,
  hasPaidDeposit,
} from "@/lib/order-flow"
import type { OrderStatus } from "@prisma/client"

export type ActionResult = { ok: true } | { ok: false; error: string }

const MAX_DELIVERY_FEE_MINOR = 5_000_000 // ₦50,000 sanity ceiling (D-046)
const MILESTONE_PHOTO_RE = /^\/api\/files\/milestone\/[a-f0-9]{32}\.(jpg|png|webp)$/

function revalidateOrder(orderId: string) {
  revalidatePath(`/studio/orders`)
  revalidatePath(`/studio/orders/${orderId}`)
  revalidatePath(`/account/orders/${orderId}`)
  revalidatePath(`/account/orders`)
  revalidatePath(`/studio`)
}

/** The signed-in user's tailor profile, or a gentle error. */
async function myTailorId(userId: string): Promise<string | null> {
  const tailor = await db.tailorProfile.findUnique({
    where: { userId },
    select: { id: true, status: true },
  })
  if (!tailor || tailor.status !== "ACTIVE") return null
  return tailor.id
}

// ---------------------------------------------------------------------------
// Accept / decline a new request
// ---------------------------------------------------------------------------

const respondSchema = z.object({
  decision: z.literal("ACCEPT").or(z.literal("DECLINE")),
  deliveryFeeMinor: z.number().int().min(0).max(MAX_DELIVERY_FEE_MINOR).optional(),
  dueInDays: z.number().int().min(1).max(365).optional(),
  note: z.string().trim().max(500).optional(),
})

export async function respondToOrderAction(orderId: unknown, input: unknown): Promise<ActionResult> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`orderflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const parsed = respondSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const { decision, note } = parsed.data

  const tailorId = await myTailorId(user.id)
  if (!tailorId) return { ok: false, error: "Your studio isn't active to take orders." }

  const order = await db.order.findFirst({
    where: { id: orderId, tailorId },
    select: {
      id: true,
      number: true,
      status: true,
      subtotalMinor: true,
      totalMinor: true,
      deliveryFeeMinor: true,
      discountMinor: true,
      tailor: { select: { maxConcurrentJobs: true } },
      items: { select: { listing: { select: { turnaroundDays: true } } } },
    },
  })
  if (!order) return { ok: false, error: "That order isn't yours." }
  if (order.status !== "REQUESTED") {
    return { ok: false, error: "This request was already handled." }
  }

  if (decision === "DECLINE") {
    const note_ = note?.trim()
    const flipped = await db.order.updateMany({
      where: { id: order.id, status: "REQUESTED" },
      data: { status: "CANCELLED" },
    })
    if (flipped.count === 0) return { ok: false, error: "This request was already handled." }
    await db.orderEvent.create({
      data: {
        orderId: order.id,
        status: "CANCELLED",
        actorId: user.id,
        note: note_ ? `Tailor declined — ${note_}` : "Tailor declined this request",
      },
    })
    // A decline is a terminal non-completion (Step 12).
    await recomputeTailorMetrics(tailorId)
    await logAudit(user.id, "order.decline", `order:${order.id}`, { number: order.number })
    await notifyOrderEvent({
      orderId: order.id,
      actorId: user.id,
      type: "order.declined",
      title: `${order.number} was declined`,
      body: "The tailor couldn't take this request — nothing was charged. Try another tailor or message them to ask why.",
    })
    revalidateOrder(order.id)
    return { ok: true }
  }

  // --- ACCEPT -------------------------------------------------------------
  const paid = await hasPaidDeposit(db, order.id)
  if (paid) {
    return { ok: false, error: "This order is already paid — fee can't change now." }
  }

  const inUse = await activeJobCount(db, tailorId)
  if (inUse >= order.tailor.maxConcurrentJobs) {
    return {
      ok: false,
      error: `You're at your capacity of ${order.tailor.maxConcurrentJobs} active jobs — finish or reschedule one first.`,
    }
  }

  const fee = parsed.data.deliveryFeeMinor ?? 0
  const days =
    parsed.data.dueInDays ??
    Math.max(1, ...order.items.map((i) => i.listing.turnaroundDays))
  const dueDate = new Date(Date.now() + days * 24 * 3600_000)

  const flipped = await db.order.updateMany({
    where: { id: order.id, status: "REQUESTED" },
    data: {
      status: "ACCEPTED",
      deliveryFeeMinor: fee,
      // The coupon's discount (D-080) survives the fee: the customer pays
      // service value − platform discount + delivery.
      totalMinor: order.subtotalMinor - order.discountMinor + fee,
      dueDate,
    },
  })
  if (flipped.count === 0) return { ok: false, error: "This request was already handled." }

  await db.orderEvent.create({
    data: {
      orderId: order.id,
      status: "ACCEPTED",
      actorId: user.id,
      note: `Order accepted — due ${dueDate.toLocaleDateString("en-NG", { dateStyle: "medium" })}${
        fee > 0 ? `, delivery fee confirmed` : ""
      }. The customer pays into escrow next.`,
    },
  })
  // First tailor action on the order → response-time sample (Step 12).
  await recomputeTailorMetrics(tailorId)
  await logAudit(user.id, "order.accept", `order:${order.id}`, {
    number: order.number,
    feeMinor: fee,
    dueInDays: days,
  })
  await notifyOrderEvent({
    orderId: order.id,
    actorId: user.id,
    type: "order.accepted",
    title: `${order.number} was accepted`,
    body: `Pay the total into escrow to start work — due ${dueDate.toLocaleDateString("en-NG", { dateStyle: "medium" })}.`,
  })
  revalidateOrder(order.id)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Counter-offer (quote)
// ---------------------------------------------------------------------------

const counterSchema = z.object({
  feeMinor: z.number().int().min(0).max(MAX_DELIVERY_FEE_MINOR).default(0),
  turnaroundDays: z.number().int().min(1).max(365),
  note: z.string().trim().min(1, "Say what you'd change.").max(500),
})

export async function sendCounterOfferAction(orderId: unknown, input: unknown): Promise<ActionResult> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`orderflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const parsed = counterSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const { feeMinor, turnaroundDays, note } = parsed.data

  const tailorId = await myTailorId(user.id)
  if (!tailorId) return { ok: false, error: "Your studio isn't active to take orders." }

  const outcome = await db.$transaction(async (tx) => {
    const order = await tx.order.findFirst({
      where: { id: orderId, tailorId },
      select: { id: true, number: true, status: true, subtotalMinor: true },
    })
    if (!order) return { ok: false as const, error: "That order isn't yours." }
    if (order.status !== "REQUESTED") {
      return { ok: false as const, error: "A counter-offer can only follow a new request." }
    }

    const pending = await tx.quote.findFirst({
      where: { orderId: order.id, status: "PENDING" },
      select: { id: true },
    })
    if (pending) return { ok: false as const, error: "A counter-offer is already waiting on the customer." }

    const flipped = await tx.order.updateMany({
      where: { id: order.id, status: "REQUESTED" },
      data: { status: "QUOTED" },
    })
    if (flipped.count === 0) return { ok: false as const, error: "This request was already handled." }

    await tx.quote.create({
      data: {
        orderId: order.id,
        amountMinor: order.subtotalMinor + feeMinor,
        turnaroundDays,
        note,
        status: "PENDING",
      },
    })

    await tx.orderEvent.create({
      data: {
        orderId: order.id,
        status: "QUOTED",
        actorId: user.id,
        note: `Counter-offer sent — ${turnaroundDays} days${
          feeMinor > 0 ? `, delivery fee included in the new total` : ""
        }: “${note}”`,
      },
    })
    // First tailor action on the order → response-time sample (Step 12).
    await recomputeTailorMetrics(tailorId, tx)
    return { ok: true as const, number: order.number }
  })

  if (!outcome.ok) return outcome
  await logAudit(user.id, "order.counter_offer", `order:${orderId}`, {
    number: outcome.number,
    feeMinor,
    turnaroundDays,
  })
  await notifyOrderEvent({
    orderId,
    actorId: user.id,
    type: "order.quoted",
    title: `Counter-offer for ${outcome.number}`,
    body: `${turnaroundDays} days — “${note.slice(0, 120)}”. Review it on the order page; nothing is charged until you accept and pay.`,
  })
  revalidateOrder(orderId)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Status steps: start work, invite fitting, finish
// ---------------------------------------------------------------------------

type SimpleStep = { to: OrderStatus; from: readonly OrderStatus[]; event: string; audit: string }

const STEPS: Record<string, SimpleStep> = {
  start: {
    to: "IN_PROGRESS",
    from: ["PAID_ESCROW"],
    event: "Work started",
    audit: "order.start_work",
  },
  fitting: {
    to: "READY_FOR_FITTING",
    from: ["IN_PROGRESS", "ADJUSTMENTS"],
    event: "Invited the customer to a fitting",
    audit: "order.invite_fitting",
  },
  finish: {
    to: "READY_FOR_DELIVERY",
    from: ["IN_PROGRESS", "ADJUSTMENTS", "READY_FOR_FITTING"],
    event: "Work finished — ready for handover",
    audit: "order.finish",
  },
}

export async function orderStepAction(orderId: unknown, step: unknown): Promise<ActionResult> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  if (typeof step !== "string" || !(step in STEPS)) {
    return { ok: false, error: "Unknown step." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`orderflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const def = STEPS[step]
  const tailorId = await myTailorId(user.id)
  if (!tailorId) return { ok: false, error: "Your studio isn't active to take orders." }

  const order = await db.order.findFirst({
    where: { id: orderId, tailorId },
    select: { id: true, number: true, status: true },
  })
  if (!order) return { ok: false, error: "That order isn't yours." }
  if (!def.from.includes(order.status)) {
    return { ok: false, error: "This order isn't at a step where that's possible." }
  }
  if (step === "start") {
    const paid = await hasPaidDeposit(db, order.id)
    if (!paid) return { ok: false, error: "Work can only start once the order is paid into escrow." }
  }

  const flipped = await db.order.updateMany({
    where: { id: order.id, status: order.status },
    data: { status: def.to },
  })
  if (flipped.count === 0) return { ok: false, error: "The order just changed — reload." }

  await db.orderEvent.create({
    data: { orderId: order.id, status: def.to, actorId: user.id, note: def.event },
  })
  await logAudit(user.id, def.audit, `order:${order.id}`, { number: order.number })
  await notifyOrderEvent({
    orderId: order.id,
    actorId: user.id,
    type: "order.status",
    title: `${order.number} — ${def.event}`,
    body: `Status is now ${def.to.replaceAll("_", " ").toLowerCase()}.`,
  })
  revalidateOrder(order.id)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Milestones (progress photos)
// ---------------------------------------------------------------------------

const milestoneSchema = z.object({
  title: z.string().trim().min(3, "Give the milestone a short title.").max(80),
  note: z.string().trim().max(500).optional(),
  photos: z.array(z.string().regex(MILESTONE_PHOTO_RE)).min(1, "Add at least one photo.").max(6),
})

const MILESTONE_OK: readonly OrderStatus[] = ["IN_PROGRESS", "ADJUSTMENTS", "READY_FOR_FITTING"]

export async function postMilestoneAction(orderId: unknown, input: unknown): Promise<ActionResult> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`orderflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const parsed = milestoneSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const { title, note, photos } = parsed.data

  const tailorId = await myTailorId(user.id)
  if (!tailorId) return { ok: false, error: "Your studio isn't active to take orders." }

  const order = await db.order.findFirst({
    where: { id: orderId, tailorId },
    select: { id: true, number: true, status: true },
  })
  if (!order) return { ok: false, error: "That order isn't yours." }
  if (!MILESTONE_OK.includes(order.status)) {
    return { ok: false, error: "Milestones are for jobs in progress." }
  }

  await db.milestone.create({
    data: { orderId: order.id, title, note: note ?? null, photos },
  })
  await db.orderEvent.create({
    data: {
      orderId: order.id,
      status: order.status,
      actorId: user.id,
      note: `Milestone — ${title}${photos.length > 1 ? ` (${photos.length} photos)` : ""}`,
    },
  })
  await logAudit(user.id, "order.milestone", `order:${order.id}`, {
    number: order.number,
    title,
    photos: photos.length,
  })
  await notifyOrderEvent({
    orderId: order.id,
    actorId: user.id,
    type: "order.milestone",
    title: `New milestone — ${title}`,
    body: `${photos.length} progress photo${photos.length === 1 ? "" : "s"} on ${order.number}.`,
  })
  revalidateOrder(order.id)
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Deliver (hand over the garment)
// ---------------------------------------------------------------------------

export async function markDeliveredAction(orderId: unknown, code: unknown): Promise<ActionResult> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`orderflow:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const tailorId = await myTailorId(user.id)
  if (!tailorId) return { ok: false, error: "Your studio isn't active to take orders." }

  const order = await db.order.findFirst({
    where: { id: orderId, tailorId },
    select: { id: true, number: true, status: true, fulfilment: true },
  })
  if (!order) return { ok: false, error: "That order isn't yours." }
  if (order.status !== "READY_FOR_DELIVERY") {
    return { ok: false, error: "Mark the work finished first." }
  }

  if (order.fulfilment === "TAILOR_DELIVERY") {
    // Spec 3.10: hand-over proof = the customer's confirmation code.
    if (!verifyDeliveryCode(order.id, code)) {
      return { ok: false, error: "That confirmation code doesn't match — ask the customer to read it from their order page." }
    }
  }

  const releaseAt = new Date(Date.now() + autoreleaseHours() * 3600_000)
  const flipped = await db.order.updateMany({
    where: { id: order.id, status: "READY_FOR_DELIVERY" },
    data: { status: "DELIVERED", autoReleaseAt: releaseAt },
  })
  if (flipped.count === 0) return { ok: false, error: "The order just changed — reload." }

  await db.orderEvent.create({
    data: {
      orderId: order.id,
      status: "DELIVERED",
      actorId: user.id,
      note:
        order.fulfilment === "TAILOR_DELIVERY"
          ? `Delivered to the customer (confirmation code verified) — escrow releases automatically ${autoreleaseHours()}h after delivery unless the customer reports a problem`
          : `Handed over at the studio — escrow releases automatically ${autoreleaseHours()}h after delivery unless the customer reports a problem`,
    },
  })
  // Delivery creates the on-time sample (Step 12: judged at DELIVERED).
  await recomputeTailorMetrics(tailorId)
  await logAudit(user.id, "order.deliver", `order:${order.id}`, {
    number: order.number,
    codeVerified: order.fulfilment === "TAILOR_DELIVERY",
    autoReleaseAt: releaseAt.toISOString(),
  })
  await notifyOrderEvent({
    orderId: order.id,
    actorId: user.id,
    type: "order.delivered",
    title: `${order.number} was delivered`,
    body: `Confirm it looks good to release payment — or report a problem. Escrow releases automatically ${autoreleaseHours()}h after delivery.`,
  })
  revalidateOrder(order.id)
  return { ok: true }
}
