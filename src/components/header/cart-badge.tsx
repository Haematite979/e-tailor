"use client"

/**
 * Header cart badge (Step 8). Server-rendered count (cookie-derived) +
 * live updates via the cart store. The pulse is a transform transition
 * driven by a data attribute — no keyframes, per spec Section 9.
 */
import * as React from "react"
import Link from "next/link"
import { useCartCount } from "@/lib/cart-store"
import { HugeiconsIcon } from "@hugeicons/react"
import { ShoppingBag01Icon } from "@hugeicons/core-free-icons"

export function CartBadge({ initialCount }: { initialCount: number }) {
  const count = useCartCount((s) => s.count)
  const pulse = useCartCount((s) => s.pulse)
  const setCount = useCartCount((s) => s.setCount)
  const badgeRef = React.useRef<HTMLSpanElement>(null)

  // Hydrate from the server value, then follow it whenever a refresh
  // re-renders the layout with a new cookie-derived count.
  React.useEffect(() => {
    setCount(initialCount)
  }, [initialCount, setCount])

  // Scale pulse on count change: set the attribute (transitions up),
  // remove it shortly after (transitions back down).
  React.useEffect(() => {
    if (pulse === 0) return
    const el = badgeRef.current
    if (!el) return
    el.dataset.bump = "1"
    const timer = window.setTimeout(() => {
      delete el.dataset.bump
    }, 180)
    return () => window.clearTimeout(timer)
  }, [pulse])

  const label =
    count > 0 ? `Cart, ${count} item${count === 1 ? "" : "s"}` : "Cart — empty"

  return (
    <Link
      href="/cart"
      aria-label={label}
      className="pressable relative flex size-11 items-center justify-center rounded-full text-foreground hover:bg-surface-hover"
    >
      <HugeiconsIcon icon={ShoppingBag01Icon} className="size-5" aria-hidden="true" />
      {count > 0 ? (
        <span
          ref={badgeRef}
          aria-hidden="true"
          className="cart-badge tnum absolute right-0.5 top-0.5 flex min-w-5 items-center justify-center rounded-full bg-accent px-1 text-xs font-semibold leading-5 text-accent-contrast"
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  )
}
