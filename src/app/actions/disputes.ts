"use server"

/**
 * Dispute actions for the two parties (Step 14, spec 3.9).
 *
 * Trust rules, following the Step 10–12 precedents:
 * - the customer opener is STRUCTURAL: "my order + openable status + paid +
 *   no dispute yet" lives in the flip's WHERE clause — a non-eligible
 *   caller simply matches nothing
 * - Dispute.orderId is @unique, so two racing tabs collapse to one row
 *   (P2002 caught and answered honestly)
 * - thread membership is structural: the order's customer, the order's
 *   tailor, or an admin — decided inside addDisputeMessage
 * - photos must be /api/files/dispute/… names the upload route minted
 *   (unguessable 32-hex); stale/orphaned files are harmless by design
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/rbac"
import { rateLimit } from "@/lib/rate-limit"
import {
  addDisputeMessage,
  notifyDisputeMessage,
  notifyDisputeOpened,
  openDispute,
  DISPUTE_PHOTO_RE,
} from "@/lib/disputes"

export type ActionResult = { ok: true } | { ok: false; error: string }

function revalidateOrder(orderId: string) {
  revalidatePath(`/account/orders/${orderId}`)
  revalidatePath(`/account/orders`)
  revalidatePath(`/studio/orders`)
  revalidatePath(`/studio/orders/${orderId}`)
  revalidatePath(`/studio`)
  revalidatePath(`/admin/disputes`)
  revalidatePath(`/admin`)
}

const openSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(20, "Describe the problem in at least 20 characters — the admin rules with your story in hand.")
    .max(2000),
  photos: z.array(z.string().regex(DISPUTE_PHOTO_RE)).max(6, "Up to 6 photos.").default([]),
})

/**
 * Customer opens a dispute on a paid, in-work or delivered order. Escrow
 * freezes (no journals move) until an admin rules.
 */
export async function openDisputeAction(orderId: unknown, input: unknown): Promise<ActionResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }

  const limited = rateLimit(`dispute-open:${user.id}`, 5, 60_000)
  if (!limited.ok) {
    return { ok: false, error: `Too many attempts — try again in ${limited.retryAfterSec}s.` }
  }

  const parsed = openSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

  try {
    const outcome = await db.$transaction((tx) =>
      openDispute(tx, {
        orderId,
        customerId: user.id,
        reason: parsed.data.reason,
        photos: parsed.data.photos,
      }),
    )

    if (!outcome.ok) {
      if (outcome.reason === "not-found") return { ok: false, error: "Order not found." }
      if (outcome.reason === "not-eligible") {
        return {
          ok: false,
          error:
            "This order can't be disputed — disputes apply to paid orders still in work or delivered, before the release window closes, and only once.",
        }
      }
      return { ok: false, error: "Something just changed on this order — refresh and try again." }
    }

    await logAudit(user.id, "dispute.open", `dispute:${outcome.disputeId}`, { orderId })
    await notifyDisputeOpened(orderId, user.id, parsed.data.reason)
    revalidateOrder(orderId)
    return { ok: true }
  } catch (err) {
    if (err instanceof Error && err.message.includes("Unique constraint")) {
      return { ok: false, error: "A dispute is already open for this order." }
    }
    console.error("[dispute] open failed", err)
    return { ok: false, error: "Something went wrong — try again." }
  }
}

const messageSchema = z.object({
  body: z
    .string()
    .trim()
    .max(2000, "Keep messages under 2000 characters.")
    .optional()
    .default(""),
  photos: z.array(z.string().regex(DISPUTE_PHOTO_RE)).max(4, "Up to 4 photos per message.").default([]),
})

/**
 * Either party (or an admin) adds to the evidence thread. The tailor's
 * first response advances OPEN → TAILOR_RESPONDED.
 */
export async function addDisputeMessageAction(
  disputeId: unknown,
  input: unknown,
): Promise<ActionResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }
  if (typeof disputeId !== "string" || disputeId.length < 6 || disputeId.length > 40) {
    return { ok: false, error: "Unknown dispute." }
  }

  const limited = rateLimit(`dispute-msg:${user.id}`, 20, 60_000)
  if (!limited.ok) {
    return { ok: false, error: `Slow down a little — try again in ${limited.retryAfterSec}s.` }
  }

  const parsed = messageSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

  const body = parsed.data.body.trim()
  if (body.length === 0 && parsed.data.photos.length === 0) {
    return { ok: false, error: "Write something or attach a photo." }
  }

  try {
    const orderId = await db.$transaction(async (tx) => {
      const outcome = await addDisputeMessage(tx, {
        disputeId,
        authorId: user.id,
        body,
        photos: parsed.data.photos,
      })
      if (!outcome.ok) throw new Error(`__dispute_${outcome.reason}__`)
      const dispute = await tx.dispute.findUnique({
        where: { id: disputeId },
        select: { orderId: true },
      })
      return { orderId: dispute?.orderId ?? "", role: outcome.role }
    })

    await notifyDisputeMessage(orderId.orderId, user.id, orderId.role, body, parsed.data.photos.length)
    if (orderId.orderId) revalidateOrder(orderId.orderId)
    return { ok: true }
  } catch (err) {
    const msg = err instanceof Error ? err.message : ""
    if (msg.includes("__dispute_not-found__")) return { ok: false, error: "Dispute not found." }
    if (msg.includes("__dispute_resolved__")) {
      return { ok: false, error: "This dispute is resolved — the thread is closed." }
    }
    if (msg.includes("__dispute_empty__")) {
      return { ok: false, error: "Write something or attach a photo." }
    }
    console.error("[dispute] message failed", err)
    return { ok: false, error: "Something went wrong — try again." }
  }
}
