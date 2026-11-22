"use client"

/**
 * Tailor's response to a new request (Step 10, spec 3.5): accept (with
 * optional delivery fee — D-039/D-046 — and due date), decline with a
 * reason, or send a counter-offer. Everything is re-validated server-side
 * (ownership, status, capacity, fee ceiling); this form only gates the UX.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import {
  respondToOrderAction,
  sendCounterOfferAction,
} from "@/app/actions/order-tailor"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, LoaderCircleIcon, MessageSquareQuoteIcon, Tick02Icon } from "@hugeicons/core-free-icons"

type Mode = "accept" | "decline" | "counter"

export function RespondPanel({
  orderId,
  suggestedDays,
}: {
  orderId: string
  suggestedDays: number
}) {
  const router = useRouter()
  const [mode, setMode] = React.useState<Mode>("accept")
  const [busy, setBusy] = React.useState(false)

  const [feeNaira, setFeeNaira] = React.useState("")
  const [dueDays, setDueDays] = React.useState(String(suggestedDays))
  const [acceptNote, setAcceptNote] = React.useState("")
  const [declineNote, setDeclineNote] = React.useState("")
  const [counterNote, setCounterNote] = React.useState("")
  const [counterDays, setCounterDays] = React.useState(String(suggestedDays))

  const feeMinor = Math.round(Number(feeNaira) * 100)

  async function respond() {
    if (busy) return
    setBusy(true)
    try {
      let res: { ok: boolean; error?: string }
      if (mode === "accept") {
        res = await respondToOrderAction(orderId, {
          decision: "ACCEPT",
          deliveryFeeMinor:
            feeNaira.trim() === "" || !Number.isFinite(feeMinor) || feeMinor < 0 ? 0 : feeMinor,
          dueInDays: Math.max(1, Math.min(365, Number(dueDays) || suggestedDays)),
          note: acceptNote.trim() || undefined,
        })
      } else if (mode === "decline") {
        res = await respondToOrderAction(orderId, {
          decision: "DECLINE",
          note: declineNote.trim() || undefined,
        })
      } else {
        res = await sendCounterOfferAction(orderId, {
          feeMinor:
            feeNaira.trim() === "" || !Number.isFinite(feeMinor) || feeMinor < 0 ? 0 : feeMinor,
          turnaroundDays: Math.max(1, Math.min(365, Number(counterDays) || suggestedDays)),
          note: counterNote.trim(),
        })
      }
      if (res.ok) {
        toast.success(
          mode === "accept"
            ? "Order accepted — the customer has been asked to pay into escrow"
            : mode === "decline"
              ? "Request declined"
              : "Counter-offer sent",
        )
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

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void respond()
      }}
    >
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="How to respond">
        {(
          [
            ["accept", "Accept", Tick02Icon],
            ["counter", "Counter-offer", MessageSquareQuoteIcon],
            ["decline", "Decline", Cancel01Icon],
          ] as const
        ).map(([value, label, Icon]) => (
          <Button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            variant={mode === value ? "primary" : "secondary"}
            size="sm"
            onClick={() => setMode(value)}
          >
            <HugeiconsIcon icon={Icon} className="size-4" aria-hidden="true" />
            {label}
          </Button>
        ))}
      </div>

      {mode !== "decline" ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Delivery fee (₦, 0 if none)" htmlFor="resp-fee">
            <Input
              id="resp-fee"
              inputMode="decimal"
              value={feeNaira}
              onChange={(e) => setFeeNaira(e.target.value.replace(/[^\d.]/g, "").slice(0, 8))}
              placeholder="0"
            />
          </Field>
          <Field
            label={mode === "counter" ? "Turnaround (days)" : "Due in (days)"}
            htmlFor="resp-days"
          >
            <Input
              id="resp-days"
              inputMode="numeric"
              value={mode === "counter" ? counterDays : dueDays}
              onChange={(e) =>
                (mode === "counter" ? setCounterDays : setDueDays)(
                  e.target.value.replace(/[^\d]/g, "").slice(0, 3),
                )
              }
            />
          </Field>
        </div>
      ) : null}

      <Field
        label={
          mode === "accept"
            ? "Note to the customer (optional)"
            : mode === "decline"
              ? "Reason (shown to the customer, optional)"
              : "What would you change? (required)"
        }
        htmlFor="resp-note"
      >
        <Textarea
          id="resp-note"
          rows={3}
          value={mode === "accept" ? acceptNote : mode === "decline" ? declineNote : counterNote}
          onChange={(e) =>
            (mode === "accept" ? setAcceptNote : mode === "decline" ? setDeclineNote : setCounterNote)(
              e.target.value.slice(0, 500),
            )
          }
          placeholder={
            mode === "accept"
              ? "e.g. I have your fabric shade in stock — excited to make this!"
              : mode === "decline"
                ? "e.g. I'm fully booked through next month"
                : "e.g. The beading on this style takes 2 extra days and more material"
          }
        />
      </Field>

      {mode !== "decline" ? (
        <p className="text-xs text-muted-foreground">
          Accepting confirms the delivery fee and due date; the customer then pays the full amount
          into escrow before work starts. You can&apos;t change the fee after that.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Declining cancels the request. The customer is never charged for a declined request.
        </p>
      )}

      <Button type="submit" disabled={busy} aria-busy={busy} variant={mode === "decline" ? "destructive" : "primary"}>
        {busy ? <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" /> : null}
        {mode === "accept" ? "Accept & request payment" : mode === "counter" ? "Send counter-offer" : "Decline request"}
      </Button>
    </form>
  )
}
