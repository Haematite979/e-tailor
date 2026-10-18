/**
 * Coupon domain (Step 15, D-080, spec 3.6 "Coupons/promo codes funded by
 * the platform" + 3.12 "promo management").
 *
 * Rules enforced here:
 * - the code is normalised (trim + UPPERCASE) before any lookup, and the
 *   alphabet is unambiguous (A–Z, 0–9 — no O/0 or I/1 style traps beyond
 *   what the charset itself allows)
 * - a coupon applies to the SUBTOTAL only, never the delivery fee — the
 *   fee is the tailor's cost pass-through, not commissionable and not
 *   discountable
 * - percent discounts round to the kobo (Math.round); amount discounts
 *   cap at the subtotal — a discount can never go below zero
 * - uses are counted from placed orders (orders carrying couponId), so
 *   the ledger and the coupon's history can never disagree; the count is
 *   taken INSIDE the placement transaction (SQLite serialises writers,
 *   which makes the maxUses check race-safe here; a Postgres move needs
 *   either a serialisable transaction or a unique (couponId, n) claim
 *   row — noted in D-080)
 * - the platform funds the discount: the deposit holds the discounted
 *   total, and at release PROMO_EXPENSE tops the tailor back up to the
 *   pre-discount value (ledger.ts)
 */
import type { Prisma } from "@prisma/client"

import { db } from "@/lib/db"

type Tx = Prisma.TransactionClient | typeof db

/** Unambiguous code charset, 4–20 chars. */
export const COUPON_CODE_RE = /^[A-Z0-9]{4,20}$/

export function normalizeCouponCode(raw: string): string {
  return raw.trim().toUpperCase()
}

export type CouponRow = {
  id: string
  code: string
  percentOff: number | null
  amountOffMinor: number | null
  maxUses: number | null
  expiresAt: Date | null
  active: boolean
}

/** The discount a valid coupon takes off a subtotal (kobo, ≥ 0, ≤ subtotal). */
export function couponDiscountMinor(subtotalMinor: number, coupon: CouponRow): number {
  let discount = 0
  if (typeof coupon.percentOff === "number" && coupon.percentOff > 0) {
    discount = Math.round((subtotalMinor * coupon.percentOff) / 100)
  } else if (typeof coupon.amountOffMinor === "number" && coupon.amountOffMinor > 0) {
    discount = coupon.amountOffMinor
  }
  return Math.min(discount, subtotalMinor)
}

export type CouponJudgement =
  | {
      ok: true
      couponId: string
      code: string
      discountMinor: number
      description: string
    }
  | { ok: false; reason: "not-found" | "inactive" | "expired" | "exhausted" | "zero" }

/** Human line for receipts and the review step ("10% off" / "₦2,000 off"). */
export function couponDescription(coupon: CouponRow): string {
  if (typeof coupon.percentOff === "number" && coupon.percentOff > 0) {
    return `${coupon.percentOff}% off`
  }
  const naira = Math.round((coupon.amountOffMinor ?? 0) / 100)
  return `₦${naira.toLocaleString("en-NG")} off`
}

/**
 * Judge a code against a subtotal. Read-only and transaction-friendly —
 * `judgeCoupon(tx, ...)` inside placement is the enforcement point; the
 * checkout preview action calls it with plain db for display.
 */
export async function judgeCoupon(
  tx: Tx,
  code: string,
  subtotalMinor: number,
): Promise<CouponJudgement> {
  const normalized = normalizeCouponCode(code)
  if (!COUPON_CODE_RE.test(normalized)) return { ok: false, reason: "not-found" }

  const coupon = await tx.coupon.findUnique({ where: { code: normalized } })
  if (!coupon) return { ok: false, reason: "not-found" }
  if (!coupon.active) return { ok: false, reason: "inactive" }
  if (coupon.expiresAt && coupon.expiresAt.getTime() <= Date.now()) {
    return { ok: false, reason: "expired" }
  }
  if (typeof coupon.maxUses === "number") {
    const uses = await tx.order.count({ where: { couponId: coupon.id } })
    if (uses >= coupon.maxUses) return { ok: false, reason: "exhausted" }
  }
  const discountMinor = couponDiscountMinor(subtotalMinor, coupon)
  if (discountMinor <= 0) return { ok: false, reason: "zero" }
  return {
    ok: true,
    couponId: coupon.id,
    code: coupon.code,
    discountMinor,
    description: couponDescription(coupon),
  }
}

/** Honest refusal copy for the checkout entry (no reason codes leak). */
export function couponRefusalCopy(
  reason: Extract<CouponJudgement, { ok: false }>["reason"],
): string {
  switch (reason) {
    case "not-found":
      return "That code doesn't exist — check the spelling."
    case "inactive":
      return "That code is no longer active."
    case "expired":
      return "That code has expired."
    case "exhausted":
      return "That code has been fully claimed."
    case "zero":
      return "That code doesn't discount this cart."
  }
}
