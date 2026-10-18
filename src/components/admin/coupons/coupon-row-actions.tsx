"use client"

/**
 * Coupon pause/activate + delete-when-unused (Step 15, D-080).
 * Hold-to-confirm on delete; pause is reversible so it's a plain toggle.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { deleteCouponAction, toggleCouponAction } from "@/app/actions/admin-coupons"
import { Button } from "@/components/ui/button"
import { HoldConfirmButton } from "@/components/hold-confirm-button"

export function CouponRowActions({
  couponId,
  code,
  active,
  used,
}: {
  couponId: string
  code: string
  active: boolean
  used: number
}) {
  const router = useRouter()
  const [busy, setBusy] = React.useState(false)

  async function run(fn: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) {
    if (busy) return
    setBusy(true)
    try {
      const res = await fn()
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success(done)
      router.refresh()
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center gap-2">
      <Button
        variant="secondary"
        size="sm"
        disabled={busy}
        onClick={() =>
          void run(
            () => toggleCouponAction(couponId),
            active ? `${code} paused — checkouts refuse it now` : `${code} is active again`,
          )
        }
      >
        {busy ? "Working…" : active ? "Pause" : "Activate"}
      </Button>
      {used === 0 ? (
        <HoldConfirmButton
          label="Delete"
          onConfirm={() => void run(() => deleteCouponAction(couponId), `${code} deleted`)}
          className="inline-flex h-8 items-center justify-center rounded-md border border-destructive/40 px-3 text-small font-medium text-destructive hover:bg-destructive/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
        />
      ) : null}
    </div>
  )
}
