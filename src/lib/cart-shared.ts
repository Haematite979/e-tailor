/**
 * Client-safe cart constants and types (Step 8).
 *
 * Split from src/lib/cart.ts so client components can share the exact
 * limits without pulling `next/headers` (and the Prisma client) into
 * the browser bundle. Anything that touches cookies or the database
 * stays in cart.ts / actions — this module must stay import-clean.
 */
import type { FabricSource } from "@/lib/types"

export const CART_COOKIE = "cart"
export const MAX_CART_LINES = 20
export const MAX_ITEM_QTY = 20

/** Cart line as stored in the cookie — references only, never prices. */
export type CartItem = {
  id: string
  listingId: string
  packageId: string | null
  addonIds: string[]
  qty: number
  fabricSource: FabricSource
  notes: string
  addedAt: number
}

/** Total item count (sum of quantities) for the header badge. */
export function cartCount(items: CartItem[]): number {
  return items.reduce((sum, item) => sum + item.qty, 0)
}
