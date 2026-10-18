"use server"

/**
 * Order placement (Step 8, spec 3.5 "Direct purchase"). Everything the
 * client shows is re-derived here from live rows inside one flow:
 * cart cookie → per-tailor items → re-priced listings → Order +
 * OrderItems + first OrderEvent, all in a transaction.
 *
 * Trust rules (Sections 5/13):
 * - prices are NEVER taken from the client — they are re-read from the
 *   listings/packages/add-ons at placement (integer kobo only)
 * - the measurement snapshot is FROZEN into the order (spec 3.4):
 *   { label, unit, data, version, sourceProfileId } — later profile
 *   edits never touch it
 * - fulfilment must be offered by EVERY item in the cart; a delivery
 *   address must belong to the customer
 * - the cart cookie is updated (this tailor's lines removed) only
 *   after the transaction commits
 *
 * Payments are Step 9: the order lands in REQUESTED and the customer
 * pays into escrow once the tailor accepts (spec 3.6 "customer pays at
 * order acceptance").
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/rbac"
import { readCart, writeCart } from "@/lib/cart"
import { judgeCoupon, normalizeCouponCode } from "@/lib/coupons"
import { formatOrderNumber } from "@/lib/format"
import { MAX_LENGTH_CM, MIN_LENGTH_CM } from "@/lib/measurements"
import { measurementInfo } from "@/lib/catalog"
import { orderSlaHours } from "@/lib/order-flow"
import { notifyOrderEvent } from "@/lib/notify"
import type { FulfilmentMethod } from "@/lib/types"

export type PlaceOrderResult =
  | { ok: true; orderId: string; number: string; count: number }
  | { ok: false; error: string }

const measurementSchema = z.object({
  label: z.string().trim().min(1, "Say who the measurements are for.").max(40),
  unit: z.literal("cm"),
  data: z.record(
    z.string().min(1).max(40),
    z.union([z.number(), z.string().trim().max(200)]),
  ),
  sourceProfileId: z.string().min(6).max(40).nullable().optional(),
  saveAsProfile: z.boolean().optional(),
})

const placeOrderSchema = z.object({
  tailorSlug: z.string().min(1).max(80),
  measurement: measurementSchema,
  fulfilment: z.enum(["DROPOFF", "PICKUP", "TAILOR_DELIVERY"]),
  addressId: z.string().min(6).max(40).nullable(),
  // Optional promo code (Step 15, D-080). Judged against the live rows
  // INSIDE the placement transaction — the preview the customer saw is a
  // convenience, never the enforcement point.
  couponCode: z.string().trim().max(20).nullable().optional(),
})

const AVAILABLE: readonly FulfilmentMethod[] = ["DROPOFF", "PICKUP", "TAILOR_DELIVERY"]

/** Internal: the coupon re-judge failed at placement — surfaces honest copy. */
class CouponRefused extends Error {
  constructor(
    public readonly reason: "not-found" | "inactive" | "expired" | "exhausted" | "zero",
  ) {
    super(reason)
  }
}

export async function placeOrderAction(input: unknown): Promise<PlaceOrderResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const parsed = placeOrderSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0].message }
  }
  const { tailorSlug, measurement, fulfilment, addressId, couponCode } = parsed.data

  // --- Cart → this tailor's lines -------------------------------------
  const cart = await readCart()
  if (cart.length === 0) return { ok: false, error: "Your cart is empty." }

  const listingIds = [...new Set(cart.map((i) => i.listingId))]
  const listings = await db.listing.findMany({
    where: { id: { in: listingIds } },
    select: {
      id: true,
      title: true,
      basePriceMinor: true,
      turnaroundDays: true,
      active: true,
      fulfilment: true,
      category: { select: { measurementFields: true } },
      tailor: { select: { id: true, slug: true, status: true } },
      packages: { select: { id: true, name: true, priceMinor: true, turnaroundDays: true } },
      addons: { select: { id: true, name: true, priceMinor: true } },
    },
  })
  const byId = new Map(listings.map((l) => [l.id, l]))

  const lines = cart.filter((i) => byId.get(i.listingId)?.tailor.slug === tailorSlug)
  if (lines.length === 0) return { ok: false, error: "That tailor has nothing in your cart." }

  // --- Availability + re-pricing --------------------------------------
  type PricedLine = {
    cartItem: (typeof cart)[number]
    listing: (typeof listings)[number]
    priceMinor: number
    addonsSnapshot: { id: string; name: string; priceMinor: number }[]
  }
  const priced: PricedLine[] = []
  let subtotalMinor = 0
  const requiredFields: string[] = []
  let methods: FulfilmentMethod[] | null = null

  for (const item of lines) {
    const listing = byId.get(item.listingId)!
    if (!listing.active || listing.tailor.status !== "ACTIVE") {
      return { ok: false, error: `"${listing.title}" is no longer available — remove it from your cart.` }
    }
    let unit = listing.basePriceMinor
    if (item.packageId) {
      const pkg = listing.packages.find((p) => p.id === item.packageId)
      if (!pkg) return { ok: false, error: `"${listing.title}": the selected package is gone — re-add the item.` }
      unit = pkg.priceMinor
    }
    const addonsSnapshot = listing.addons.filter((a) => item.addonIds.includes(a.id))
    const lineTotal = (unit + addonsSnapshot.reduce((s, a) => s + a.priceMinor, 0)) * item.qty
    subtotalMinor += lineTotal

    const fields = Array.isArray(listing.category.measurementFields)
      ? (listing.category.measurementFields as string[])
      : []
    for (const f of fields) if (!requiredFields.includes(f)) requiredFields.push(f)

    const itemMethods = (Array.isArray(listing.fulfilment) ? listing.fulfilment : []) as FulfilmentMethod[]
    methods = methods === null ? itemMethods : methods.filter((m) => itemMethods.includes(m))

    priced.push({ cartItem: item, listing, priceMinor: unit, addonsSnapshot })
  }

  if (!methods || methods.length === 0 || !methods.includes(fulfilment)) {
    return { ok: false, error: "That fulfilment option isn't offered for everything in this cart." }
  }

  // --- Measurement validation (per required fields) -------------------
  const data: Record<string, number | string> = {}
  for (const [key, value] of Object.entries(measurement.data)) {
    const info = measurementInfo(key)
    if (info.kind === "length") {
      const cm = typeof value === "number" ? value : Number.parseFloat(value)
      if (!Number.isFinite(cm) || cm < MIN_LENGTH_CM || cm > MAX_LENGTH_CM) {
        return { ok: false, error: `${info.label}: enter a measurement between ${MIN_LENGTH_CM} and ${MAX_LENGTH_CM} cm.` }
      }
      data[key] = Math.round(cm * 10) / 10
    } else {
      const text = typeof value === "string" ? value.trim() : String(value).trim()
      if (text.length === 0) {
        return { ok: false, error: `${info.label}: this field is required.` }
      }
      data[key] = text.slice(0, 200)
    }
  }
  for (const field of requiredFields) {
    if (!(field in data)) {
      return { ok: false, error: `${measurementInfo(field).label} is required for this order.` }
    }
  }

  // --- Delivery address -------------------------------------------------
  let deliveryAddressId: string | null = null
  if (fulfilment === "TAILOR_DELIVERY") {
    if (!addressId) return { ok: false, error: "Pick a delivery address." }
    const address = await db.address.findFirst({
      where: { id: addressId, userId: user.id },
      select: { id: true },
    })
    if (!address) return { ok: false, error: "That address isn't yours anymore." }
    deliveryAddressId = address.id
  }

  const tailor = await db.tailorProfile.findUnique({
    where: { slug: tailorSlug },
    select: { id: true, businessName: true },
  })
  if (!tailor) return { ok: false, error: "That tailor no longer exists." }

  // Optional: save the measurements as a profile on the way through.
  if (measurement.saveAsProfile && !measurement.sourceProfileId) {
    const profileData: Record<string, number> = {}
    for (const [k, v] of Object.entries(data)) if (typeof v === "number") profileData[k] = v
    if (Object.keys(profileData).length > 0) {
      const mine = await db.measurementProfile.findMany({
        where: { userId: user.id },
        select: { label: true },
      })
      let label = measurement.label
      let n = 2
      while (mine.some((p) => p.label.toLowerCase() === label.toLowerCase())) {
        label = `${measurement.label} (${n++})`
      }
      await db.measurementProfile.create({
        data: { userId: user.id, label, unit: "cm", data: profileData, version: 1 },
      })
      await logAudit(user.id, "measurement.create", `user:${user.id}`, {
        label,
        via: "checkout",
      })
    }
  }

  // --- Create the order (transaction) -----------------------------------
  // Delivery fee: tailor confirms at acceptance (D-039); a coupon's
  // discount is folded in inside the transaction below (D-080) so the
  // judged amount can never drift from the frozen one.

  const snapshot = {
    label: measurement.label,
    unit: measurement.unit,
    data,
    sourceProfileId: measurement.sourceProfileId ?? null,
  }

  let created: { id: string; number: string; discountMinor: number } | null = null
  for (let attempt = 0; attempt < 3 && !created; attempt++) {
    try {
      created = await db.$transaction(async (tx) => {
        // Coupon enforcement happens here, inside the same transaction as
        // the order row: active + unexpired + under maxUses (uses counted
        // from placed orders), discount off the SUBTOTAL only.
        let couponId: string | null = null
        let discountMinor = 0
        if (couponCode) {
          const judged = await judgeCoupon(tx, couponCode, subtotalMinor)
          if (!judged.ok) {
            throw new CouponRefused(judged.reason)
          }
          couponId = judged.couponId
          discountMinor = judged.discountMinor
        }

        const order = await tx.order.create({
          data: {
            number: formatOrderNumber(Date.now() + attempt), // unique; retried on P2002
            customerId: user.id,
            tailorId: tailor.id,
            status: "REQUESTED",
            measurementSnapshot: snapshot,
            subtotalMinor,
            deliveryFeeMinor: 0,
            discountMinor,
            couponId,
            totalMinor: subtotalMinor - discountMinor,
            currency: "NGN",
            fulfilment,
            deliveryAddressId,
          },
          select: { id: true, number: true, discountMinor: true },
        })

        for (const line of priced) {
          await tx.orderItem.create({
            data: {
              orderId: order.id,
              listingId: line.listing.id,
              packageId: line.cartItem.packageId,
              quantity: line.cartItem.qty,
              priceMinor: line.priceMinor,
              notes: line.cartItem.notes || null,
              fabricSource: line.cartItem.fabricSource,
              refImages: [],
              addonsSnapshot: line.addonsSnapshot,
            },
          })
        }

        await tx.orderEvent.create({
          data: {
            orderId: order.id,
            status: "REQUESTED",
            actorId: user.id,
            note: `Order placed (${priced.length} service${priced.length === 1 ? "" : "s"}, ${fulfilmentLabelShort(fulfilment)})`,
          },
        })

        return order
      })
    } catch (err) {
      if (err instanceof CouponRefused) {
        const copy = {
          "not-found": "That promo code doesn't exist — check the spelling.",
          inactive: "That promo code is no longer active.",
          expired: "That promo code has expired.",
          exhausted: "That promo code has been fully claimed.",
          zero: "That promo code doesn't discount this cart.",
        } as const
        return { ok: false, error: copy[err.reason] }
      }
      const code = (err as { code?: string }).code
      if (code === "P2002") continue // number collision — retry with a new seq
      throw err
    }
  }
  if (!created) return { ok: false, error: "Couldn't create the order — try again." }

  // --- Post-commit: cart cookie, audit, revalidation --------------------
  const remaining = cart.filter((i) => byId.get(i.listingId)?.tailor.slug !== tailorSlug)
  await writeCart(remaining)
  await logAudit(user.id, "order.create", `order:${created.id}`, {
    number: created.number,
    tailor: tailorSlug,
    items: priced.length,
    subtotalMinor,
    discountMinor: created.discountMinor,
    couponCode: couponCode ? normalizeCouponCode(couponCode) : null,
    fulfilment,
  })
  // Step 11: "new request" to the tailor (the counterparty).
  await notifyOrderEvent({
    orderId: created.id,
    actorId: user.id,
    type: "order.requested",
    title: `New request from ${user.name ?? "a customer"}`,
    body: `${created.number} — ${priced.length} service${priced.length === 1 ? "" : "s"}. Respond within ${orderSlaHours()}h or it expires.`,
  })

  revalidatePath("/cart")
  revalidatePath("/account")
  revalidatePath("/account/orders")
  return {
    ok: true,
    orderId: created.id,
    number: created.number,
    count: remaining.reduce((sum, item) => sum + item.qty, 0),
  }
}

function fulfilmentLabelShort(method: FulfilmentMethod): string {
  switch (method) {
    case "DROPOFF":
      return "customer drops off"
    case "PICKUP":
      return "pick-up from tailor"
    case "TAILOR_DELIVERY":
      return "tailor delivers"
    default:
      return method
  }
}
