"use client"

/**
 * Retry button for a FAILED payout (Step 15, D-084). One deliberate
 * click — the primitives underneath are idempotent (conditional status
 * flips), so a double-click is a no-op, not a double transfer.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { retryPayoutAction } from "@/app/actions/admin-payouts"
import { Button } from "@/components/ui/button"

export function RetryPayoutButton({ payoutId }: { payoutId: string }) {
  const router = useRouter()
  const [busy, setBusy] = React.useState(false)

  async function retry() {
    if (busy) return
    setBusy(true)
    try {
      const res = await retryPayoutAction(payoutId)
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success(
        res.status === "processing"
          ? "Payout re-driven to the provider — processing"
          : "Payout re-driven",
      )
      router.refresh()
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button variant="secondary" size="sm" onClick={() => void retry()} disabled={busy}>
      {busy ? "Retrying…" : "Retry"}
    </Button>
  )
}
