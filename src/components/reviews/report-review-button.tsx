"use client"

/**
 * Quiet report affordance on storefront reviews (Step 15, D-082). One
 * line of text, not a loud button — reporting is an edge action. The
 * audit log is the store (review.reported rows surface in /admin/flags
 * and the reviews console); no new table for a one-bit signal.
 */
import * as React from "react"
import { toast } from "sonner"

import { reportReviewAction } from "@/app/actions/reviews"

export function ReportReviewButton({ reviewId }: { reviewId: string }) {
  const [open, setOpen] = React.useState(false)
  const [reason, setReason] = React.useState("")
  const [busy, setBusy] = React.useState(false)

  async function submit() {
    if (busy) return
    setBusy(true)
    try {
      const res = await reportReviewAction(reviewId, reason)
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success("Reported — our team will take a look")
      setOpen(false)
      setReason("")
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Report
      </button>
    )
  }

  return (
    <span className="flex items-center gap-1.5">
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="What's wrong?"
        aria-label="What's wrong with this review?"
        maxLength={300}
        className="h-7 w-40 rounded-md border border-border bg-surface px-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      />
      <button
        type="button"
        onClick={() => void submit()}
        disabled={busy || reason.trim().length < 3}
        className="text-xs font-medium text-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {busy ? "Sending…" : "Send"}
      </button>
      <button
        type="button"
        onClick={() => setOpen(false)}
        className="text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        Cancel
      </button>
    </span>
  )
}
