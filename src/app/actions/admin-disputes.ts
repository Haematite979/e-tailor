"use server"

/**
 * Admin dispute actions (Step 14, spec 3.12 "Disputes console").
 *
 * Every action re-checks the ADMIN role against the database (Section 13 —
 * no stale-JWT trust, same gate as admin-kyc) and writes an audit row.
 * The ruling is the platform's only money-moving admin action so far —
 * hold-to-confirm sits in the UI (D-076); here the guards are structural:
 * the conditional dispute flip makes a double ruling impossible.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser, hasRole } from "@/lib/rbac"
import { rateLimit } from "@/lib/rate-limit"
import {
  notifyDisputeResolved,
  resolveDispute,
  startDisputeReview,
} from "@/lib/disputes"
import type { DisputeResolution } from "@/lib/types"

export type ActionResult = { ok: true } | { ok: false; error: string }

async function requireAdmin(): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }
  if (!hasRole(user, "ADMIN")) return { ok: false, error: "Admins only." }
  return { ok: true, userId: user.id }
}

function revalidateDispute(disputeId: string, orderId: string, tailorSlug: string | null) {
  revalidatePath(`/admin/disputes`)
  revalidatePath(`/admin/disputes/${disputeId}`)
  revalidatePath(`/admin`)
  revalidatePath(`/account/orders/${orderId}`)
  revalidatePath(`/account/orders`)
  revalidatePath(`/studio/orders`)
  revalidatePath(`/studio/orders/${orderId}`)
  revalidatePath(`/studio`)
  if (tailorSlug) revalidatePath(`/tailors/${tailorSlug}`)
}

/** Admin picks the case up — OPEN/TAILOR_RESPONDED → UNDER_REVIEW. */
export async function startDisputeReviewAction(disputeId: unknown): Promise<ActionResult> {
  const gate = await requireAdmin()
  if (!gate.ok) return { ok: false, error: gate.error }
  if (typeof disputeId !== "string" || disputeId.length < 6 || disputeId.length > 40) {
    return { ok: false, error: "Unknown dispute." }
  }

  const limited = rateLimit(`dispute-review:${gate.userId}`, 30, 60_000)
  if (!limited.ok) return { ok: false, error: `Too many actions — retry in ${limited.retryAfterSec}s.` }

  const dispute = await db.dispute.findUnique({
    where: { id: disputeId },
    select: { orderId: true, order: { select: { tailor: { select: { slug: true } } } } },
  })
  if (!dispute) return { ok: false, error: "Dispute not found." }

  const outcome = await startDisputeReview(db, disputeId)
  if (!outcome.ok) {
    return { ok: false, error: "This dispute was just resolved or picked up — refresh." }
  }

  await logAudit(gate.userId, "admin.dispute.review", `dispute:${disputeId}`, { orderId: dispute.orderId })
  revalidateDispute(disputeId, dispute.orderId, dispute.order.tailor.slug)
  return { ok: true }
}

const resolveSchema = z.object({
  resolution: z.enum(["FULL_REFUND", "PARTIAL_REFUND", "REDO", "RELEASE"]),
  // Naira, whole numbers only — converted to minor units here.
  refundNaira: z
    .number()
    .int("Refund must be a whole naira amount.")
    .positive("Refund must be greater than zero.")
    .max(100_000_000)
    .optional(),
  note: z.string().trim().max(500, "Keep the ruling note under 500 characters.").optional().default(""),
})

/**
 * Admin rules: full refund, partial refund, redo, or release. This is the
 * only place dispute money moves, and it shares the Step 10 escrow exits
 * so journals and metric hooks cannot drift.
 */
export async function resolveDisputeAction(disputeId: unknown, input: unknown): Promise<ActionResult> {
  const gate = await requireAdmin()
  if (!gate.ok) return { ok: false, error: gate.error }
  if (typeof disputeId !== "string" || disputeId.length < 6 || disputeId.length > 40) {
    return { ok: false, error: "Unknown dispute." }
  }

  const limited = rateLimit(`dispute-resolve:${gate.userId}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: `Too many actions — retry in ${limited.retryAfterSec}s.` }

  const parsed = resolveSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

  const { resolution, refundNaira, note } = parsed.data
  if (resolution === "PARTIAL_REFUND" && typeof refundNaira !== "number") {
    return { ok: false, error: "Enter the naira amount to refund to the customer." }
  }
  if (resolution !== "PARTIAL_REFUND" && typeof refundNaira === "number") {
    return { ok: false, error: "A refund amount only applies to a partial-refund ruling." }
  }

  const dispute = await db.dispute.findUnique({
    where: { id: disputeId },
    select: { orderId: true, order: { select: { tailor: { select: { slug: true } } } } },
  })
  if (!dispute) return { ok: false, error: "Dispute not found." }

  try {
    const outcome = await db.$transaction((tx) =>
      resolveDispute(tx, {
        disputeId,
        adminId: gate.userId,
        resolution: resolution as DisputeResolution,
        refundMinor: typeof refundNaira === "number" ? refundNaira * 100 : null,
        note: note.trim() || null,
      }),
    )

    if (!outcome.ok) {
      if (outcome.reason === "not-found") return { ok: false, error: "Dispute not found." }
      if (outcome.reason === "already-resolved") {
        return { ok: false, error: "This dispute was already resolved." }
      }
      if (outcome.reason === "bad-refund") {
        return { ok: false, error: "That refund amount isn't valid for this order's escrow." }
      }
      // kept-share: the refund swallows the tailor's whole share.
      return {
        ok: false,
        error:
          "That refund would take the tailor's entire share — rule a full refund instead, or lower the amount.",
      }
    }

    await logAudit(gate.userId, "admin.dispute.resolve", `dispute:${disputeId}`, {
      orderId: dispute.orderId,
      resolution,
      refundMinor: outcome.refundMinor,
      note: note.trim() || null,
    })
    await notifyDisputeResolved(dispute.orderId, gate.userId, resolution, outcome.refundMinor)
    revalidateDispute(disputeId, dispute.orderId, dispute.order.tailor.slug)
    return { ok: true }
  } catch (err) {
    console.error("[dispute] resolve failed", err)
    return { ok: false, error: "The ruling failed — nothing was moved. Try again." }
  }
}
