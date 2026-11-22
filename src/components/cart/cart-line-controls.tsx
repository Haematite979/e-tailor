"use client"

/**
 * Cart line controls (Step 8, spec Section 9): quantity stepper with
 * 44px buttons and a tabular-numeral value, plus remove. Value changes
 * are never animated (numbers don't move); the optimistic local count
 * is reconciled by router.refresh() once the action confirms.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { removeCartItemAction, updateCartQtyAction } from "@/app/actions/cart"
import { useCartCount } from "@/lib/cart-store"
import { MAX_ITEM_QTY } from "@/lib/cart-shared"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon, MinusIcon, TrashIcon } from "@hugeicons/core-free-icons"

export function CartLineControls({
  itemId,
  qty,
  disabled,
}: {
  itemId: string
  qty: number
  disabled?: boolean
}) {
  const router = useRouter()
  const setCartCount = useCartCount((s) => s.setCount)
  const [localQty, setLocalQty] = React.useState(qty)
  const [pending, setPending] = React.useState(false)

  // Keep in step if the server re-renders the row after a refresh.
  React.useEffect(() => setLocalQty(qty), [qty])

  async function setQty(next: number) {
    if (disabled || pending) return
    if (next < 0 || next > MAX_ITEM_QTY) return
    const previous = localQty
    setLocalQty(next)
    setPending(true)
    try {
      const res = await updateCartQtyAction(itemId, next)
      if (!res.ok) {
        setLocalQty(previous)
        toast.error(res.error)
        return
      }
      setCartCount(res.count)
      router.refresh()
    } catch {
      setLocalQty(previous)
      toast.error("Network error — try again.")
    } finally {
      setPending(false)
    }
  }

  async function remove() {
    if (pending) return
    setPending(true)
    try {
      const res = await removeCartItemAction(itemId)
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      setCartCount(res.count)
      router.refresh()
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex items-center justify-between gap-3 sm:justify-end">
      <div
        className="flex items-center gap-1 rounded-md border border-border bg-surface"
        role="group"
        aria-label="Quantity"
      >
        <button
          type="button"
          onClick={() => void setQty(localQty - 1)}
          disabled={disabled || pending}
          aria-label={localQty <= 1 ? "Remove item" : "Decrease quantity"}
          className="pressable flex size-11 items-center justify-center rounded-l-md text-foreground hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50"
        >
          {localQty <= 1 ? <HugeiconsIcon icon={TrashIcon} className="size-4" aria-hidden="true" /> : <HugeiconsIcon icon={MinusIcon} className="size-4" aria-hidden="true" />}
        </button>
        <span aria-live="polite" className="tnum min-w-8 text-center text-body font-medium text-foreground">
          {localQty}
        </span>
        <button
          type="button"
          onClick={() => void setQty(localQty + 1)}
          disabled={disabled || pending || localQty >= MAX_ITEM_QTY}
          aria-label="Increase quantity"
          className="pressable flex size-11 items-center justify-center rounded-r-md text-foreground hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50"
        >
          <HugeiconsIcon icon={Add01Icon} className="size-4" aria-hidden="true" />
        </button>
      </div>

      <button
        type="button"
        onClick={() => void remove()}
        disabled={disabled || pending}
        className="pressable flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-danger/10 hover:text-danger focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        aria-label={`Remove ${localQty === 1 ? "item" : "items"} from cart`}
      >
        <HugeiconsIcon icon={TrashIcon} className="size-4" aria-hidden="true" />
      </button>
    </div>
  )
}
