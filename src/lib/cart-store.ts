"use client"

/**
 * Client-side cart count store (Step 8, spec Section 9: "cart badge
 * updates with a quick scale pulse (transition, not keyframes)").
 *
 * The server renders the header badge with the cookie-derived count;
 * this store lets any client flow (add-to-cart, qty stepper, remove)
 * update the badge instantly and fire the pulse, without a full
 * router.refresh. Values always originate from server action results
 * (the cookie is the source of truth), so the optimistic window is one
 * round-trip at most.
 */
import { create } from "zustand"

type CartCountState = {
  count: number
  /** Increments on every count change; drives the badge pulse effect. */
  pulse: number
  setCount: (n: number) => void
}

export const useCartCount = create<CartCountState>((set) => ({
  count: 0,
  pulse: 0,
  setCount: (n) =>
    set((state) => (n === state.count ? state : { count: n, pulse: state.pulse + 1 })),
}))
