"use server"

/**
 * Coupon preview for the checkout review step (Step 15, D-080).
 *
 * Display-only judgement against the re-derived cart subtotal — the
 * enforcement point is placeOrderAction's in-transaction re-judge, so a
 * stale preview can never freeze a wrong discount. Rate-limited: code
 * entry is the classic enumeration surface (10 tries/min per user).
 */
import { z } from "zod"

import { db } from "@/lib/db"
import { couponRefusalCopy, judgeCoupon, normalizeCouponCode } from "@/lib/coupons"
import { getCartView } from "@/lib/cart"
import { getCurrentUser } from "@/lib/rbac"
import { rateLimit } from "@/lib/rate-limit"

export type CouponPreviewResult =
  | { ok: true; code: string; description: string; discountMinor: number }
  | { ok: false; error: string }

const previewSchema = z.object({
  tailorSlug: z.string().min(1).max(80),
  code: z.string().trim().min(3).max(20),
})

export async function previewCouponAction(input: unknown): Promise<CouponPreviewResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const parsed = previewSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: "Enter a promo code." }
  const { tailorSlug, code } = parsed.data

  const limited = rateLimit(`coupon-preview:${user.id}`, 10, 60_000)
  if (!limited.ok) {
    return { ok: false, error: "Too many tries — wait a minute and try again." }
  }

  // The subtotal is re-derived server-side from the cart cookie + live
  // listing rows — the client contributes identity only (same rule as
  // placement).
  const view = await getCartView()
  const group = view.groups.find((g) => g.tailor.slug === tailorSlug)
  if (!group || group.items.length === 0) {
    return { ok: false, error: "That tailor has nothing in your cart." }
  }

  const judged = await judgeCoupon(db, normalizeCouponCode(code), group.subtotalMinor)
  if (!judged.ok) return { ok: false, error: couponRefusalCopy(judged.reason) }
  return {
    ok: true,
    code: judged.code,
    description: judged.description,
    discountMinor: judged.discountMinor,
  }
}
