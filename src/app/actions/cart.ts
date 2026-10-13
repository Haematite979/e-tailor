"use server"

/**
 * Cart actions (Step 8, spec Sections 2/3.1/9).
 *
 * The cart cookie is untrusted storage: these actions validate every
 * input against live rows (listing active, package/add-ons belong to the
 * listing) before writing, and the cookie only ever receives references
 * — prices are recomputed on read (src/lib/cart.ts). No session is
 * required: anonymous carts are the spec 3.1 flow ("prompted at
 * checkout"), and the cookie survives sign-in untouched.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import {
  cartCount,
  MAX_CART_LINES,
  MAX_ITEM_QTY,
  readCart,
  writeCart,
  type CartItem,
} from "@/lib/cart"

export type CartActionResult =
  | { ok: true; count: number }
  | { ok: false; error: string }

const addSchema = z.object({
  listingId: z.string().min(6).max(40),
  packageId: z.string().min(6).max(40).nullable(),
  addonIds: z.array(z.string().min(6).max(40)).max(8),
  qty: z.number().int().min(1).max(MAX_ITEM_QTY).default(1),
  fabricSource: z.enum(["CUSTOMER", "TAILOR"]).default("CUSTOMER"),
  notes: z.string().max(300).default(""),
})

/** Client-side line id: enough entropy to be unique within one cart. */
function newCartItemId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
}

export async function addToCartAction(input: unknown): Promise<CartActionResult> {
  const parsed = addSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: "That selection couldn't be added — refresh and try again." }
  }
  const data = parsed.data

  // Live validation: the listing must be publicly buyable right now.
  const listing = await db.listing.findFirst({
    where: { id: data.listingId, active: true, tailor: { status: "ACTIVE" } },
    select: {
      id: true,
      packages: { select: { id: true } },
      addons: { select: { id: true } },
    },
  })
  if (!listing) return { ok: false, error: "This service is no longer available." }

  if (data.packageId && !listing.packages.some((p) => p.id === data.packageId)) {
    return { ok: false, error: "That package is no longer offered." }
  }
  const knownAddons = new Set(listing.addons.map((a) => a.id))
  for (const addonId of data.addonIds) {
    if (!knownAddons.has(addonId)) {
      return { ok: false, error: "One of the selected add-ons is no longer offered." }
    }
  }

  const items = await readCart()

  // Merge with an identical line (same listing, package, add-ons, fabric
  // source AND notes — notes are part of identity so nothing is silently
  // overwritten).
  const sameConfig = (a: CartItem) =>
    a.listingId === data.listingId &&
    a.packageId === data.packageId &&
    a.fabricSource === data.fabricSource &&
    a.notes === data.notes &&
    a.addonIds.length === data.addonIds.length &&
    a.addonIds.every((id) => data.addonIds.includes(id))

  const existing = items.find(sameConfig)
  if (existing) {
    existing.qty = Math.min(existing.qty + data.qty, MAX_ITEM_QTY)
    await writeCart(items)
  } else {
    if (items.length >= MAX_CART_LINES) {
      return { ok: false, error: "Your cart is full (20 lines) — check out or remove something." }
    }
    items.push({
      id: newCartItemId(),
      listingId: data.listingId,
      packageId: data.packageId,
      addonIds: data.addonIds,
      qty: data.qty,
      fabricSource: data.fabricSource,
      notes: data.notes,
      addedAt: Date.now(),
    })
    await writeCart(items)
  }

  revalidatePath("/cart")
  return { ok: true, count: cartCount(items) }
}

export async function updateCartQtyAction(
  itemId: string,
  qty: number,
): Promise<CartActionResult> {
  if (!Number.isInteger(qty) || qty < 0 || qty > MAX_ITEM_QTY) {
    return { ok: false, error: "Quantity must be between 1 and 20." }
  }
  const items = await readCart()
  const item = items.find((i) => i.id === itemId)
  if (!item) return { ok: false, error: "That item already left your cart." }

  if (qty === 0) {
    // qty 0 removes the line (the stepper's minus button at 1).
    const next = items.filter((i) => i.id !== itemId)
    await writeCart(next)
    revalidatePath("/cart")
    return { ok: true, count: cartCount(next) }
  }

  item.qty = qty
  await writeCart(items)
  revalidatePath("/cart")
  return { ok: true, count: cartCount(items) }
}

export async function removeCartItemAction(itemId: string): Promise<CartActionResult> {
  const items = await readCart()
  const next = items.filter((i) => i.id !== itemId)
  if (next.length === items.length) {
    return { ok: false, error: "That item already left your cart." }
  }
  await writeCart(next)
  revalidatePath("/cart")
  return { ok: true, count: cartCount(next) }
}
