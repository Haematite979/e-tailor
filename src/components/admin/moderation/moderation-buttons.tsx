"use client"

/**
 * Admin moderation buttons (Step 15, D-082). Destructive actions
 * (deactivate, hide, suspend) take a reason where the counterpart sees
 * one and route through the server's structural guards; restores are a
 * single deliberate click. All of them audit server-side.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import {
  deactivateListingAction,
  reactivateListingAction,
  reapproveReviewAction,
  restoreTailorAction,
  suspendTailorAction,
  unapproveReviewAction,
} from "@/app/actions/admin-moderation"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

function useAction() {
  const router = useRouter()
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  async function run(fn: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) {
    if (busy) return
    setBusy(true)
    try {
      const res = await fn()
      if (!res.ok) {
        setError(res.error)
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
  return { busy, error, run }
}

// ---------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------

export function ListingModerationButtons({
  listingId,
  active,
}: {
  listingId: string
  active: boolean
}) {
  const { busy, run } = useAction()
  return active ? (
    <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => deactivateListingAction(listingId), "Listing deactivated — the studio was notified")}>
      {busy ? "Working…" : "Deactivate"}
    </Button>
  ) : (
    <Button variant="secondary" size="sm" disabled={busy} onClick={() => void run(() => reactivateListingAction(listingId), "Listing restored")}>
      {busy ? "Working…" : "Reactivate"}
    </Button>
  )
}

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------

export function ReviewModerationButtons({
  reviewId,
  approved,
}: {
  reviewId: string
  approved: boolean
}) {
  const { busy, error, run } = useAction()
  const [reason, setReason] = React.useState("")
  const [editing, setEditing] = React.useState(false)

  if (approved) {
    return (
      <div className="flex flex-col items-end gap-1">
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => {
            setEditing(true)
          }}
        >
          Hide
        </Button>
        {editing ? (
          <div className="flex flex-col items-end gap-1">
            <Field label="Reason (sent to the reviewer)" htmlFor={`reason-${reviewId}`}>
              <Input
                id={`reason-${reviewId}`}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Off-topic or abusive content"
                maxLength={300}
                className="h-8 w-64"
              />
            </Field>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || reason.trim().length < 3}
                onClick={() =>
                  void run(
                    () => unapproveReviewAction(reviewId, reason),
                    "Review hidden — the rating aggregate was recomputed",
                  )
                }
              >
                {busy ? "Working…" : "Confirm hide"}
              </Button>
            </div>
          </div>
        ) : null}
        {error ? <p className="text-small text-destructive">{error}</p> : null}
      </div>
    )
  }

  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={busy}
      onClick={() => void run(() => reapproveReviewAction(reviewId), "Review restored")}
    >
      {busy ? "Working…" : "Restore"}
    </Button>
  )
}

// ---------------------------------------------------------------------------
// Tailors
// ---------------------------------------------------------------------------

export function TailorStatusButtons({
  tailorId,
  status,
}: {
  tailorId: string
  status: "ACTIVE" | "SUSPENDED" | string
}) {
  const { busy, error, run } = useAction()
  const [reason, setReason] = React.useState("")
  const [editing, setEditing] = React.useState(false)

  if (status === "ACTIVE") {
    return (
      <div className="flex flex-col items-end gap-1">
        {!editing ? (
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => setEditing(true)}>
            Suspend
          </Button>
        ) : (
          <div className="flex flex-col items-end gap-1">
            <Field label="Reason (sent to the studio)" htmlFor={`susp-${tailorId}`}>
              <Input
                id={`susp-${tailorId}`}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Repeated off-platform payment requests"
                maxLength={300}
                className="h-8 w-64"
              />
            </Field>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={busy || reason.trim().length < 3}
                onClick={() =>
                  void run(() => suspendTailorAction(tailorId, reason), "Studio suspended — they were notified")
                }
              >
                {busy ? "Working…" : "Confirm suspend"}
              </Button>
            </div>
          </div>
        )}
        {error ? <p className="text-small text-destructive">{error}</p> : null}
      </div>
    )
  }

  if (status === "SUSPENDED") {
    return (
      <Button
        variant="secondary"
        size="sm"
        disabled={busy}
        onClick={() => void run(() => restoreTailorAction(tailorId), "Studio restored")}
      >
        {busy ? "Working…" : "Restore"}
      </Button>
    )
  }

  return null
}
