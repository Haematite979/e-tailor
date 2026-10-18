"use server"

/**
 * Admin coupon actions (Step 15, D-080, spec 3.12 "promo management").
 *
 * Economics are frozen at creation: percent/amount, maxUses, expiry are
 * the whole coupon — there is no edit path (editing a live coupon's
 * economics retroactively changes what outstanding carts expect; the
 * honest retire path is pause, the honest change path is a new code).
 * Delete is offered only when zero orders reference the code, so history
 * can never orphan.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { requireAdminGate } from "@/lib/admin-gate"
import { rateLimit } from "@/lib/rate-limit"
import { COUPON_CODE_RE, normalizeCouponCode } from "@/lib/coupons"

export type AdminActionResult = { ok: true } | { ok: false; error: string }

const createSchema = z
  .object({
    code: z.string().trim().min(4).max(20),
    percentOff: z.number().int().min(1).max(90).optional(),
    amountNaira: z.number().int().min(1).max(10_000_000).optional(),
    maxUses: z.number().int().min(1).max(1_000_000).optional(),
    expiresAt: z.string().trim().optional(), // yyyy-mm-dd, optional
  })
  .refine((v) => (v.percentOff ? true : v.amountNaira ? true : false), {
    message: "Pick a percent or a naira amount (not both, not neither).",
  })
  .refine((v) => !(v.percentOff && v.amountNaira), {
    message: "A coupon is either percent-off or naira-off — not both.",
  })

export async function createCouponAction(input: unknown): Promise<AdminActionResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }

  const limited = rateLimit(`admin-coupon:${gate.userId}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: `Too many actions — retry in ${limited.retryAfterSec}s.` }

  const parsed = createSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

  const code = normalizeCouponCode(parsed.data.code)
  if (!COUPON_CODE_RE.test(code)) {
    return { ok: false, error: "Codes are 4–20 letters/digits (A–Z, 0–9)." }
  }

  let expiresAt: Date | null = null
  if (parsed.data.expiresAt) {
    const d = new Date(`${parsed.data.expiresAt}T23:59:59Z`)
    if (Number.isNaN(d.getTime()) || d.getTime() < Date.now()) {
      return { ok: false, error: "Expiry must be a valid future date." }
    }
    expiresAt = d
  }

  try {
    const coupon = await db.coupon.create({
      data: {
        code,
        percentOff: parsed.data.percentOff ?? null,
        amountOffMinor: parsed.data.amountNaira ? parsed.data.amountNaira * 100 : null,
        maxUses: parsed.data.maxUses ?? null,
        expiresAt,
        active: true,
      },
      select: { id: true },
    })
    await logAudit(gate.userId, "admin.coupon.create", `coupon:${coupon.id}`, {
      code,
      percentOff: parsed.data.percentOff ?? null,
      amountOffMinor: parsed.data.amountNaira ? parsed.data.amountNaira * 100 : null,
      maxUses: parsed.data.maxUses ?? null,
      expiresAt,
    })
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") {
      return { ok: false, error: "That code already exists." }
    }
    throw err
  }

  revalidatePath("/admin/coupons")
  revalidatePath("/admin")
  return { ok: true }
}

/** Pause/resume. Pause keeps history + receipts readable; checkouts refuse it. */
export async function toggleCouponAction(couponId: unknown): Promise<AdminActionResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }
  if (typeof couponId !== "string" || couponId.length < 6 || couponId.length > 40) {
    return { ok: false, error: "Unknown coupon." }
  }

  const limited = rateLimit(`admin-coupon:${gate.userId}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: `Too many actions — retry in ${limited.retryAfterSec}s.` }

  const coupon = await db.coupon.findUnique({
    where: { id: couponId },
    select: { id: true, code: true, active: true },
  })
  if (!coupon) return { ok: false, error: "Coupon not found." }

  const next = !coupon.active
  await db.coupon.update({ where: { id: coupon.id }, data: { active: next } })
  await logAudit(gate.userId, next ? "admin.coupon.activate" : "admin.coupon.pause", `coupon:${coupon.id}`, {
    code: coupon.code,
  })

  revalidatePath("/admin/coupons")
  return { ok: true }
}

/** Hard delete — only when no order ever used it (history stays truthful). */
export async function deleteCouponAction(couponId: unknown): Promise<AdminActionResult> {
  const gate = await requireAdminGate()
  if (!gate.ok) return { ok: false, error: gate.error }
  if (typeof couponId !== "string" || couponId.length < 6 || couponId.length > 40) {
    return { ok: false, error: "Unknown coupon." }
  }

  const limited = rateLimit(`admin-coupon:${gate.userId}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: `Too many actions — retry in ${limited.retryAfterSec}s.` }

  const coupon = await db.coupon.findUnique({
    where: { id: couponId },
    select: { id: true, code: true, _count: { select: { orders: true } } },
  })
  if (!coupon) return { ok: false, error: "Coupon not found." }
  if (coupon._count.orders > 0) {
    return {
      ok: false,
      error: `${coupon._count.orders} order${coupon._count.orders === 1 ? "" : "s"} used this code — pause it instead (history must stay readable).`,
    }
  }

  await db.coupon.delete({ where: { id: coupon.id } })
  await logAudit(gate.userId, "admin.coupon.delete", `coupon:${coupon.id}`, { code: coupon.code })

  revalidatePath("/admin/coupons")
  revalidatePath("/admin")
  return { ok: true }
}
