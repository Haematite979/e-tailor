"use client"

/**
 * Admin ruling panel (Step 14, spec 3.12 "Admin reviews and rules: full
 * refund, partial refund, redo, or release").
 *
 * The ruling is irreversible money movement, so the four options are a
 * native radio group (fieldset/radiogroup semantics, arrow keys free) with
 * plain-language consequences, the partial-refund amount is a whole-naira
 * input validated against the escrow shown, and submission is
 * hold-to-confirm (spec Section 8) — the same affordance as the customer's
 * dispute opener.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import {
  resolveDisputeAction,
  startDisputeReviewAction,
} from "@/app/actions/admin-disputes"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { HoldConfirmButton } from "@/components/hold-confirm-button"
import { HugeiconsIcon } from "@hugeicons/react"
import { EyeIcon, LoaderCircleIcon } from "@hugeicons/core-free-icons"

type Resolution = "FULL_REFUND" | "PARTIAL_REFUND" | "REDO" | "RELEASE"

const OPTIONS: { value: Resolution; label: string; detail: string }[] = [
  {
    value: "RELEASE",
    label: "Release to the tailor",
    detail: "The work stands. Escrow is released minus the platform fee — the customer keeps the garment.",
  },
  {
    value: "PARTIAL_REFUND",
    label: "Partial refund to the customer",
    detail: "The customer gets part of the money back; the tailor keeps the rest minus commission on their share.",
  },
  {
    value: "FULL_REFUND",
    label: "Full refund to the customer",
    detail: "The order failed. Everything held in escrow goes back to the customer's payment method.",
  },
  {
    value: "REDO",
    label: "The tailor reworks it",
    detail: "A second chance: the order returns to adjustments, escrow stays held until the rework is delivered.",
  },
]

export function RulingPanel({
  disputeId,
  active,
  status,
  heldMinor,
  subtotalMinor,
  currency,
  commissionBps,
}: {
  disputeId: string
  /** False once RESOLVED — the panel retires to a note. */
  active: boolean
  status: "OPEN" | "TAILOR_RESPONDED" | "UNDER_REVIEW"
  heldMinor: number
  subtotalMinor: number
  currency: string
  /** Live per-tailor bps (override or platform default), for the preview. */
  commissionBps: number
}) {
  const router = useRouter()
  const [resolution, setResolution] = React.useState<Resolution | null>(null)
  const [refundNaira, setRefundNaira] = React.useState("")
  const [note, setNote] = React.useState("")
  const [busy, setBusy] = React.useState(false)

  const ngn = (minor: number) =>
    (minor / 100).toLocaleString("en-NG", {
      style: "currency",
      currency: "NGN",
      maximumFractionDigits: 0,
    })

  const refundMinor = Number.parseInt(refundNaira, 10)
  const validRefund =
    Number.isInteger(refundMinor) && refundMinor > 0 && refundMinor * 100 < heldMinor
  // Preview the kept share: fee applies to the un-refunded subtotal only.
  const feePreview =
    resolution === "PARTIAL_REFUND" && validRefund
      ? Math.round((Math.max(0, subtotalMinor - refundMinor * 100) * commissionBps) / 10_000)
      : null
  const keptPreview =
    resolution === "PARTIAL_REFUND" && validRefund && feePreview != null
      ? heldMinor - refundMinor * 100 - feePreview
      : null
  const keptTooSmall =
    keptPreview != null
      ? keptPreview <= 0
      : resolution === "PARTIAL_REFUND" && validRefund && feePreview === 0
        ? heldMinor - refundMinor * 100 <= 0
        : false

  async function startReview() {
    if (busy) return
    setBusy(true)
    try {
      const res = await startDisputeReviewAction(disputeId)
      if (res.ok) {
        toast.success("Case marked under review.")
        router.refresh()
      } else {
        toast.error(res.error)
      }
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  async function submit() {
    if (busy || !resolution) return
    if (resolution === "PARTIAL_REFUND" && !validRefund) {
      toast.error("Enter a whole-naira refund smaller than the escrow held.")
      return
    }
    setBusy(true)
    try {
      const res = await resolveDisputeAction(disputeId, {
        resolution,
        // State is a string from the input — parse before the wire so the
        // zod number schema sees a number.
        ...(resolution === "PARTIAL_REFUND" && validRefund
          ? { refundNaira: Number.parseInt(refundNaira, 10) }
          : {}),
        note: note.trim(),
      })
      if (res.ok) {
        toast.success("Ruling delivered — both parties have been notified.")
        router.refresh()
      } else {
        toast.error(res.error)
      }
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  if (!active) {
    return (
      <p className="text-small text-muted-foreground">
        This case is closed. The ruling and its ledger entries are immutable —
        corrections happen through new entries, never edits.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {status !== "UNDER_REVIEW" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void startReview()}
          >
            {busy ? (
              <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <HugeiconsIcon icon={EyeIcon} className="size-4" aria-hidden="true" />
            )}
            Mark as under review
          </Button>
          <p className="text-xs text-muted-foreground">
            Optional — signals to both sides that the platform has the case.
          </p>
        </div>
      ) : null}

      <fieldset className="flex flex-col gap-2">
        <legend className="text-small font-medium text-foreground">The ruling</legend>
        {OPTIONS.map((opt) => {
          const checked = resolution === opt.value
          return (
            <label
              key={opt.value}
              className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors duration-150 ${
                checked ? "border-accent bg-accent/10" : "border-border hover:bg-surface-hover"
              }`}
            >
              <input
                type="radio"
                name="dispute-resolution"
                value={opt.value}
                checked={checked}
                onChange={() => setResolution(opt.value)}
                className="mt-1 size-4 shrink-0 accent-[var(--accent)]"
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-small font-medium text-foreground">{opt.label}</span>
                <span className="text-small text-muted-foreground">{opt.detail}</span>
                {opt.value === "PARTIAL_REFUND" && checked ? (
                  <span className="mt-2 flex flex-col gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <label htmlFor="refund-naira" className="text-small text-foreground">
                        Refund to customer (₦):
                      </label>
                      <Input
                        id="refund-naira"
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        value={refundNaira}
                        onChange={(e) => setRefundNaira(e.target.value)}
                        className="w-40"
                        placeholder="e.g. 15000"
                        aria-describedby="refund-preview"
                      />
                    </span>
                    <span id="refund-preview" className="text-xs text-muted-foreground">
                      Escrow held: {ngn(heldMinor)}
                      {validRefund && feePreview != null && keptPreview != null ? (
                        keptTooSmall ? (
                          <span className="text-danger">
                            {" "}
                            — this leaves the tailor nothing; rule a full refund instead or lower the amount.
                          </span>
                        ) : (
                          <>
                            {" "}
                            → customer {ngn(refundMinor * 100)} · platform fee {ngn(feePreview)} ·
                            tailor keeps {ngn(keptPreview)}
                          </>
                        )
                      ) : refundNaira !== "" && !validRefund ? (
                        <span className="text-danger">
                          {" "}
                          — enter a whole-naira amount smaller than {ngn(heldMinor)}.
                        </span>
                      ) : null}
                    </span>
                  </span>
                ) : null}
              </span>
            </label>
          )
        })}
      </fieldset>

      <Field
        label="Ruling note (both sides will see this)"
        htmlFor="ruling-note"
        hint="What you weighed and why — this lands in the thread, the notifications and the audit log. Optional, up to 500 characters."
      >
        <Textarea
          id="ruling-note"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 500))}
          placeholder="e.g. The photos show the collar deviation the customer described, but the fabric and stitching match the listing — a partial refund covers the repair."
        />
      </Field>

      <div className="flex flex-wrap items-center gap-3">
        <HoldConfirmButton
          label="Hold to deliver the ruling"
          holdLabel="Keep holding — delivering the ruling…"
          confirmLabel="Ruling delivered"
          onConfirm={() => void submit()}
          disabled={busy || !resolution}
        />
        {!resolution ? (
          <p className="text-xs text-muted-foreground">Pick one of the four outcomes first.</p>
        ) : null}
      </div>
    </div>
  )
}
