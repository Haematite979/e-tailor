"use server"

/**
 * Admin payout actions (Step 15, D-084, spec 3.12 "Payouts
 * (approve/retry/export)" — the deferred Step 13 console debt).
 *
 * No approval gate exists by design (D-070: PENDING→PROCESSING is the
 * provider's accept, not an operator's decision). The admin lever here
 * is RETRY: a FAILED payout is re-armed (fresh reservation reference on
 * the same row) and driven to the provider. `rearmPayout` +
 * `drivePayout` are the Step 13 primitives — conditional flips make a
 * double retry a no-op, which is exactly what the console wants.
 */
import { revalidatePath } from "next/cache"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { requireAdminGate } from "@/lib/admin-gate"
import { rateLimit } from "@/lib/rate-limit"
import { drivePayout, rearmPayout } from "@/lib/payout-flow"

export type PayoutActionResult =
  | { ok: true; status: string }
  | { ok: false; error: string }

export async function retryPayoutAction(payoutId: unknown): Promise<PayoutActionResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }
  if (typeof payoutId !== "string" || payoutId.length < 6 || payoutId.length > 40) {
    return { ok: false, error: "Unknown payout." }
  }

  const limited = rateLimit(`admin-payout:${gate.userId}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: `Too many actions — retry in ${limited.retryAfterSec}s.` }

  const payout = await db.payout.findUnique({
    where: { id: payoutId },
    select: { id: true, status: true, amountMinor: true, tailorId: true },
  })
  if (!payout) return { ok: false, error: "Payout not found." }
  if (payout.status !== "FAILED") {
    return { ok: false, error: "Only FAILED payouts can be retried." }
  }

  try {
    // Re-arm + provider drive in one transaction, matching the retry
    // sweep's discipline (fresh reservation journal, same row).
    const rearm = await db.$transaction((tx) => rearmPayout(tx, payout.id))
    if (!rearm.ok) {
      return { ok: false, error: "Couldn't re-arm this payout — refresh and try again." }
    }
    const outcome = await drivePayout(payout.id, gate.userId)
    await logAudit(gate.userId, "admin.payout.retry", `payout:${payout.id}`, {
      outcome,
      amountMinor: payout.amountMinor,
    })

    revalidatePath("/admin/payouts")
    revalidatePath("/admin")
    if (outcome === "noop") {
      return { ok: false, error: "The payout moved on its own — refresh." }
    }
    return { ok: true, status: outcome }
  } catch (err) {
    console.error("[admin] payout retry failed", err)
    return { ok: false, error: "The retry failed — nothing was moved. Try again." }
  }
}
