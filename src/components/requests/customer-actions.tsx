"use client"

/**
 * Customer-side board actions (D-112): award a bid (two-step confirm) and
 * close the brief. Awarding converts the request into a normal REQUESTED
 * order — the customer lands on the order page, where payment happens only
 * after the tailor accepts (the standard escrow flow).
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { awardBidAction, closeRequestAction } from "@/app/actions/requests"
import { Button } from "@/components/ui/button"
import { HugeiconsIcon } from "@hugeicons/react"
import { CancelCircleIcon, LoaderCircleIcon, PartyPopperIcon } from "@hugeicons/core-free-icons"

export function AwardBidButton({
  requestId,
  bidId,
  studioName,
  amount,
}: {
  requestId: string
  bidId: string
  studioName: string
  amount: string
}) {
  const router = useRouter()
  const [armed, setArmed] = React.useState(false)
  const [busy, setBusy] = React.useState(false)

  async function award() {
    if (busy) return
    setBusy(true)
    try {
      const res = await awardBidAction(requestId, bidId)
      if (res.ok) {
        toast.success(`Awarded to ${studioName} — order ${res.orderNumber} created`)
        router.push(`/account/orders/${res.orderId}`)
      } else {
        toast.error(res.error)
        setArmed(false)
      }
    } catch {
      toast.error("Network error — try again.")
      setArmed(false)
    } finally {
      setBusy(false)
    }
  }

  if (!armed) {
    return (
      <Button size="sm" variant="secondary" onClick={() => setArmed(true)}>
        <HugeiconsIcon icon={PartyPopperIcon} className="size-4" aria-hidden="true" /> Award
      </Button>
    )
  }

  return (
    <div className="flex items-center gap-2" role="group" aria-label="Confirm award">
      <Button size="sm" disabled={busy} onClick={() => void award()} aria-busy={busy}>
        {busy ? (
          <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
        ) : null}
        Award {amount} to {studioName}?
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => setArmed(false)}
      >
        Cancel
      </Button>
    </div>
  )
}

export function CloseRequestButton({ requestId }: { requestId: string }) {
  const router = useRouter()
  const [armed, setArmed] = React.useState(false)
  const [busy, setBusy] = React.useState(false)

  async function close() {
    if (busy) return
    setBusy(true)
    try {
      const res = await closeRequestAction(requestId)
      if (res.ok) {
        toast.success("Brief closed — waiting bidders have been notified")
        router.refresh()
      } else {
        toast.error(res.error)
        setArmed(false)
      }
    } catch {
      toast.error("Network error — try again.")
      setArmed(false)
    } finally {
      setBusy(false)
    }
  }

  if (!armed) {
    return (
      <Button size="sm" variant="ghost" onClick={() => setArmed(true)}>
        <HugeiconsIcon icon={CancelCircleIcon} className="size-4" aria-hidden="true" /> Close without awarding
      </Button>
    )
  }

  return (
    <div className="flex items-center gap-2" role="group" aria-label="Confirm close">
      <Button size="sm" variant="destructive" disabled={busy} onClick={() => void close()} aria-busy={busy}>
        {busy ? <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" /> : null}
        Close this brief?
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setArmed(false)}>
        Keep it open
      </Button>
    </div>
  )
}
