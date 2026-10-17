"use server"

/**
 * Tailor-side payout actions (Step 13, spec 3.6/5/13).
 *
 * Trust rules (the codebase discipline):
 * - the target TailorProfile is always addressed by the session user's
 *   userId — row-level ownership is structural
 * - amount guards (minimum, available balance, one in-flight) run inside
 *   the creation transaction in src/lib/payout-flow.ts — never trusting
 *   anything computed on the client
 * - the provider call happens after the transaction commits; a provider
 *   rejection fails the payout honestly and reverses the reservation
 * - mutations are rate-limited and audit-logged
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { rateLimit } from "@/lib/rate-limit"
import { getCurrentUser } from "@/lib/rbac"
import { createPayout, drivePayout } from "@/lib/payout-flow"

export type PayoutActionResult = { ok: true } | { ok: false; error: string }

const requestSchema = z.object({
  amountMinor: z
    .number()
    .int("Enter a whole amount.")
    .positive("Enter an amount above zero.")
    .max(2_000_000_000, "That amount is too large."),
  reason: z.string().trim().max(200, "Keep the note under 200 characters.").optional(),
})

export async function requestPayoutAction(input: unknown): Promise<PayoutActionResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`payout:request:${user.id}`, 5, 60_000)
  if (!limited.ok) {
    return { ok: false, error: "Too many attempts — wait a minute and try again." }
  }

  const parsed = requestSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0].message }
  }

  // Ownership is structural: the profile is keyed by the session's user
  // id, so no other studio's money can ever be addressed.
  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true },
  })
  if (!tailor) return { ok: false, error: "Studio not found." }

  const created = await createPayout({
    tailorId: tailor.id,
    amountMinor: parsed.data.amountMinor,
    currency: "NGN",
    reason: parsed.data.reason?.trim() ? parsed.data.reason.trim() : "Withdrawal",
    actorId: user.id,
  })
  if (!created.ok) return { ok: false, error: created.error }

  const driven = await drivePayout(created.payoutId, user.id)

  revalidatePath("/studio/earnings")
  revalidatePath("/studio")

  if (driven === "failed") {
    return {
      ok: false,
      error: "The transfer was rejected by the provider — the money is back in your balance. Check your bank details and try again.",
    }
  }

  return { ok: true }
}
