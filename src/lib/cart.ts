/**
 * Cart domain (Step 8, spec Section 2: "/cart — multiple items from one
 * tailor per cart (separate carts per tailor)").
 *
 * Storage decision (D-036): the cookie holds ONLY item references — ids,
 * quantity, fabric source, notes — never prices. Every render of /cart,
 * /checkout and every placeOrder re-reads the listings and computes money
 * server-side, so a tampered cookie can at worst reference rows it can
 * already see publicly, never invent a price. Grouping into per-tailor
 * carts happens at read time (getCartView), which keeps the cookie flat
 * and lets a user shop several tailors before choosing whose cart to
 * check out. The Section 4 sketch has no Cart table — a cookie cart also
 * carries anonymous carts across sign-in (spec 3.1: browse now, account
 * at checkout), which a userId-keyed table cannot.
 */
import { cookies } from "next/headers"
import { z } from "zod"

import { db } from "@/lib/db"
import {
  CART_COOKIE,
  MAX_CART_LINES,
  MAX_ITEM_QTY,
  cartCount,
  type CartItem,
} from "@/lib/cart-shared"
import type { FabricSource, FulfilmentMethod } from "@/lib/types"

// Re-exported for server consumers (actions/pages) — client components
// must import from @/lib/cart-shared instead (this file pulls
// next/headers + Prisma).
export { CART_COOKIE, MAX_CART_LINES, MAX_ITEM_QTY, cartCount }
export type { CartItem }

const CART_MAX_AGE = 60 * 60 * 24 * 30 // 30 days

// ---------------------------------------------------------------------------
// Cookie shape (untrusted input — always validated)
// ---------------------------------------------------------------------------

const id = z.string().min(6).max(40)

const cartItemSchema = z.object({
  id,
  listingId: id,
  packageId: id.nullable(),
  addonIds: z.array(id).max(8),
  qty: z.number().int().min(1).max(MAX_ITEM_QTY),
  fabricSource: z.enum(["CUSTOMER", "TAILOR"]),
  notes: z.string().max(300),
  addedAt: z.number().int().nonnegative(),
})

const cartCookieSchema = z.object({
  v: z.literal(1),
  items: z.array(cartItemSchema).max(MAX_CART_LINES),
})

/** Parse the cookie; anything malformed degrades to an empty cart. */
export async function readCart(): Promise<CartItem[]> {
  const store = await cookies()
  const raw = store.get(CART_COOKIE)?.value
  if (!raw) return []
  try {
    const parsed = cartCookieSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data.items : []
  } catch {
    return []
  }
}

/** Write the cart cookie. Only legal from Server Actions / route handlers. */
export async function writeCart(items: CartItem[]): Promise<void> {
  const store = await cookies()
  store.set(CART_COOKIE, JSON.stringify({ v: 1, items }), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: CART_MAX_AGE,
  })
}

// ---------------------------------------------------------------------------
// Server-side view: re-price everything from the database
// ---------------------------------------------------------------------------

export type CartAddonSnapshot = { id: string; name: string; priceMinor: number }

export type CartViewItem = {
  itemId: string
  listingId: string
  slug: string
  title: string
  image: string | null
  packageName: string | null
  packageDays: number | null
  addons: CartAddonSnapshot[]
  qty: number
  fabricSource: FabricSource
  notes: string
  turnaroundDays: number
  unitPriceMinor: number // package/base price + add-ons (integer kobo)
  lineTotalMinor: number
  available: boolean
  reason: string | null
}

export type CartGroup = {
  tailor: {
    id: string
    slug: string
    businessName: string
    address: string | null
    ratingAvg: number
    ratingCount: number
    verified: boolean
  }
  items: CartViewItem[]
  /** Union of measurement fields across this group's items (spec 3.4). */
  requiredFields: string[]
  /** Fulfilment methods every item in the group can honour. */
  availableMethods: FulfilmentMethod[]
  subtotalMinor: number
  allAvailable: boolean
}

export type CartView = {
  groups: CartGroup[]
  count: number
}

/**
 * Re-price the cart cookie against the database and group it per tailor.
 * Prices, availability, fulfilment methods and measurement requirements
 * all come from live rows — the cookie contributes identity only.
 */
export async function getCartView(): Promise<CartView> {
  const items = await readCart()
  if (items.length === 0) return { groups: [], count: 0 }

  const listingIds = [...new Set(items.map((i) => i.listingId))]
  const listings = await db.listing.findMany({
    where: { id: { in: listingIds } },
    select: {
      id: true,
      slug: true,
      title: true,
      media: true,
      basePriceMinor: true,
      turnaroundDays: true,
      active: true,
      fulfilment: true,
      category: { select: { measurementFields: true } },
      tailor: {
        select: {
          id: true,
          slug: true,
          businessName: true,
          address: true,
          ratingAvg: true,
          ratingCount: true,
          verifiedAt: true,
          status: true,
        },
      },
      packages: { select: { id: true, name: true, priceMinor: true, turnaroundDays: true } },
      addons: { select: { id: true, name: true, priceMinor: true } },
    },
  })
  const byId = new Map(listings.map((l) => [l.id, l]))

  const groupMap = new Map<string, CartGroup>()
  const orderIndex = new Map<string, number>() // first-seen order per tailor
  const methodsInit = new Set<string>() // groups whose fulfilment intersection started

  for (const item of items) {
    const listing = byId.get(item.listingId)

    let available = true
    let reason: string | null = null
    let pkg: { id: string; name: string; priceMinor: number; turnaroundDays: number } | null = null
    let addons: CartAddonSnapshot[] = []
    let basePriceMinor = 0

    if (!listing) {
      available = false
      reason = "This service no longer exists."
    } else {
      const tailorActive = listing.tailor.status === "ACTIVE"
      if (!listing.active || !tailorActive) {
        available = false
        reason = listing.active ? "This tailor is currently unavailable." : "This service is paused."
      }
      if (item.packageId) {
        pkg = listing.packages.find((p) => p.id === item.packageId) ?? null
        if (!pkg) {
          available = false
          reason = "The package you picked is gone — remove and re-add."
        }
      }
      // Deleted add-ons drop out silently; the price follows live rows.
      addons = listing.addons.filter((a) => item.addonIds.includes(a.id))
      basePriceMinor = listing.basePriceMinor
    }

    const unitPriceMinor = (pkg?.priceMinor ?? basePriceMinor) + addons.reduce((s, a) => s + a.priceMinor, 0)

    const viewItem: CartViewItem = {
      itemId: item.id,
      listingId: item.listingId,
      slug: listing?.slug ?? "",
      title: listing?.title ?? "Removed service",
      image: listing && Array.isArray(listing.media) ? ((listing.media as string[])[0] ?? null) : null,
      packageName: pkg?.name ?? null,
      packageDays: pkg?.turnaroundDays ?? null,
      addons,
      qty: item.qty,
      fabricSource: item.fabricSource,
      notes: item.notes,
      turnaroundDays: pkg?.turnaroundDays ?? listing?.turnaroundDays ?? 0,
      unitPriceMinor,
      lineTotalMinor: unitPriceMinor * item.qty,
      available,
      reason,
    }

    const tailorKey = listing?.tailor.id ?? `gone-${item.listingId}`
    let group = groupMap.get(tailorKey)
    if (!group) {
      if (!listing) {
        // Orphaned item (listing deleted): a bucket of its own so the
        // rest of the cart stays check-out-able.
        group = {
          tailor: {
            id: tailorKey,
            slug: "",
            businessName: "Unavailable tailor",
            address: null,
            ratingAvg: 0,
            ratingCount: 0,
            verified: false,
          },
          items: [],
          requiredFields: [],
          availableMethods: [],
          subtotalMinor: 0,
          allAvailable: false,
        }
        orderIndex.set(tailorKey, orderIndex.size)
      } else {
        group = {
          tailor: {
            id: listing.tailor.id,
            slug: listing.tailor.slug,
            businessName: listing.tailor.businessName,
            address: listing.tailor.address,
            ratingAvg: listing.tailor.ratingAvg,
            ratingCount: listing.tailor.ratingCount,
            verified: listing.tailor.verifiedAt !== null,
          },
          items: [],
          requiredFields: [],
          availableMethods: [],
          subtotalMinor: 0,
          allAvailable: true,
        }
        orderIndex.set(tailorKey, orderIndex.size)
      }
      groupMap.set(tailorKey, group)
    }

    group.items.push(viewItem)
    if (available) {
      group.subtotalMinor += viewItem.lineTotalMinor
      // Measurement requirements: union across the group's categories.
      const fields = Array.isArray(listing!.category.measurementFields)
        ? (listing!.category.measurementFields as string[])
        : []
      for (const f of fields) if (!group.requiredFields.includes(f)) group.requiredFields.push(f)
      // Fulfilment: intersection across the group's available items. An
      // unavailable item must not veto methods for the rest of the cart.
      const methods = (Array.isArray(listing!.fulfilment) ? listing!.fulfilment : []) as FulfilmentMethod[]
      if (!methodsInit.has(tailorKey)) {
        group.availableMethods = methods
        methodsInit.add(tailorKey)
      } else {
        group.availableMethods = group.availableMethods.filter((m) => methods.includes(m))
      }
    } else {
      group.allAvailable = false
    }
  }

  const groups = [...groupMap.values()].sort(
    (a, b) => (orderIndex.get(a.tailor.id) ?? 0) - (orderIndex.get(b.tailor.id) ?? 0),
  )

  return { groups, count: cartCount(items) }
}
