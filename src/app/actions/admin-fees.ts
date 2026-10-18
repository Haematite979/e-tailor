"use server"

/**
 * Admin fee actions (Step 15, D-081, spec 3.12 "Fee and commission
 * rules"). One editable knob at v1: the platform default commission
 * (whole basis points, 0–5000). The value lands in PlatformSetting and
 * is read INSIDE every release transaction, so this change affects the
 * next release — never a fee already frozen on an order row (D-045).
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { requireAdminGate } from "@/lib/admin-gate"
import { rateLimit } from "@/lib/rate-limit"
import { COMMISSION_BPS_BOUNDS } from "@/lib/payments"
import { readSettingInt, SETTING_COMMISSION_DEFAULT, writeSettingInt } from "@/lib/settings"

export type FeeActionResult = { ok: true } | { ok: false; error: string }

const setSchema = z.object({
  bps: z.number().int().min(COMMISSION_BPS_BOUNDS.min).max(COMMISSION_BPS_BOUNDS.max),
})

export async function setDefaultCommissionAction(input: unknown): Promise<FeeActionResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }

  const limited = rateLimit(`admin-fees:${gate.userId}`, 10, 60_000)
  if (!limited.ok) return { ok: false, error: `Too many actions — retry in ${limited.retryAfterSec}s.` }

  const parsed = setSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

  const previous = await readSettingInt(db, SETTING_COMMISSION_DEFAULT, COMMISSION_BPS_BOUNDS)

  // The write is one upsert; the audit lands POST-COMMIT (the logAudit
  // helper writes through the global client — inside a $transaction on
  // SQLite it would deadlock on the write lock until the tx times out
  // and rolls back, losing the write. Same discipline as every other
  // admin action: transaction first, audit after.)
  await writeSettingInt(db, SETTING_COMMISSION_DEFAULT, parsed.data.bps, COMMISSION_BPS_BOUNDS)
  await logAudit(gate.userId, "admin.fees.default_set", "setting:commission.default", {
    from: previous,
    to: parsed.data.bps,
  })

  revalidatePath("/admin/fees")
  revalidatePath("/admin")
  return { ok: true }
}

/** Remove the override — resolution falls back to env / hard default. */
export async function clearDefaultCommissionAction(): Promise<FeeActionResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }

  const limited = rateLimit(`admin-fees:${gate.userId}`, 10, 60_000)
  if (!limited.ok) return { ok: false, error: `Too many actions — retry in ${limited.retryAfterSec}s.` }

  const previous = await readSettingInt(db, SETTING_COMMISSION_DEFAULT, COMMISSION_BPS_BOUNDS)
  if (previous === null) return { ok: false, error: "No setting row exists." }

  await db.platformSetting.delete({ where: { key: SETTING_COMMISSION_DEFAULT } })
  await logAudit(gate.userId, "admin.fees.default_clear", "setting:commission.default", {
    from: previous,
    to: null,
  })

  revalidatePath("/admin/fees")
  revalidatePath("/admin")
  return { ok: true }
}

/** Per-tailor override (spec 3.12 "per tailor tier"); null clears it. */
const overrideSchema = z.object({
  tailorId: z.string().min(6).max(40),
  bps: z.number().int().min(COMMISSION_BPS_BOUNDS.min).max(COMMISSION_BPS_BOUNDS.max).nullable(),
})

export async function setTailorCommissionAction(input: unknown): Promise<FeeActionResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }

  const limited = rateLimit(`admin-fees:${gate.userId}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: `Too many actions — retry in ${limited.retryAfterSec}s.` }

  const parsed = overrideSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

  const tailor = await db.tailorProfile.findUnique({
    where: { id: parsed.data.tailorId },
    select: { id: true, commissionBps: true, businessName: true },
  })
  if (!tailor) return { ok: false, error: "Tailor not found." }

  await db.tailorProfile.update({
    where: { id: tailor.id },
    data: { commissionBps: parsed.data.bps },
  })
  await logAudit(gate.userId, "admin.fees.tailor_override", `tailor:${tailor.id}`, {
    businessName: tailor.businessName,
    from: tailor.commissionBps,
    to: parsed.data.bps,
  })

  revalidatePath("/admin/fees")
  return { ok: true }
}
