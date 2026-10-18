"use client"

/**
 * Admin refund panel (Step 15, D-083). The refund is money leaving
 * escrow on an operator's decision, so it takes a reason + the
 * hold-to-confirm pattern (2s press) — same deliberateness as the
 * dispute ruling. The button preview states exactly what returns.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { adminRefundOrderAction } from "@/app/actions/admin-orders"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { HoldConfirmButton } from "@/components/hold-confirm-button"
import { formatMoney } from "@/lib/format"

export function AdminRefundPanel({
  orderId,
  number,
  heldMinor,
  currency,
}: {
  orderId: string
  number: string
  heldMinor: number
  currency: string
}) {
  const router = useRouter()
  const [reason, setReason] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  async function refund() {
    if (busy) return
    setBusy(true)
    try {
      const res = await adminRefundOrderAction(orderId, reason)
      if (!res.ok) {
        setError(res.error)
        toast.error(res.error)
        return
      }
      toast.success(`${number} refunded — ${formatMoney(heldMinor, currency)} returns from escrow`)
      router.refresh()
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle>Admin refund</CardTitle>
        <CardDescription>
          Returns {formatMoney(heldMinor, currency)} from escrow to the customer. The studio is
          notified with your reason; the disputes console owns delivered orders.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Field label="Reason (shown to the customer)" htmlFor="refund-reason">
          <Input
            id="refund-reason"
            value={reason}
            onChange={(e) => {
              setReason(e.target.value)
              setError(null)
            }}
            placeholder="e.g. Studio can't meet the deadline — agreed cancellation"
            maxLength={300}
          />
        </Field>
        {error ? (
          <p className="text-small text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <p className="text-small text-muted-foreground">
            Hold to confirm — there is no undo.
          </p>
          <HoldConfirmButton
            label={`Refund ${formatMoney(heldMinor, currency)}`}
            onConfirm={() => void refund()}
            disabled={busy || reason.trim().length < 3}
          />
        </div>
      </CardContent>
    </Card>
  )
}
