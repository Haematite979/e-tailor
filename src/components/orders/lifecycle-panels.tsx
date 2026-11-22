"use client"

/**
 * Customer-side lifecycle panels (Step 10, spec 3.5/3.10):
 *
 * - QuotePanel: respond to the tailor's counter-offer (accept → new
 *   total/due date apply and payment unlocks; decline → back to the
 *   original request).
 * - FittingPanel: approve the fitting (work continues) or request
 *   adjustments (counts against the included revision rounds).
 * - DeliveryPanel: "Received, looks good" confirms delivery and releases
 *   escrow; for TAILOR_DELIVERY the panel also displays the 6-digit
 *   hand-over code the tailor must enter (stateless HMAC, spec 3.10).
 * - CancelPanel: cancellation with a reason (alert-dialog guarded).
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import {
  cancelOrderAction,
  confirmDeliveryAction,
  fittingResponseAction,
  respondToQuoteAction,
} from "@/app/actions/order-customer"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, LoaderCircleIcon, MessageCircleWarningIcon, ShieldCheckIcon, Tick02Icon } from "@hugeicons/core-free-icons"

function useRun() {
  const router = useRouter()
  return React.useCallback(
    async (fn: () => Promise<{ ok: boolean; error?: string }>, success: string) => {
      const res = await fn()
      if (res.ok) {
        toast.success(success)
        router.refresh()
        return true
      }
      toast.error(res.error)
      return false
    },
    [router],
  )
}

// ---------------------------------------------------------------------------

export function QuotePanel({
  orderId,
  amountNaira,
  turnaroundDays,
}: {
  orderId: string
  amountNaira: string
  turnaroundDays: number
}) {
  const run = useRun()
  const [busy, setBusy] = React.useState<"accept" | "decline" | null>(null)

  return (
    <div className="flex flex-col gap-3">
      <p className="text-small text-foreground">
        {turnaroundDays} day{turnaroundDays === 1 ? "" : "s"} · new total{" "}
        <span className="font-semibold">{amountNaira}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy != null}
          aria-busy={busy === "accept"}
          onClick={() => {
            setBusy("accept")
            void run(
              () => respondToQuoteAction(orderId, true),
              "Counter-offer accepted — pay into escrow to start the job",
            ).finally(() => setBusy(null))
          }}
        >
          {busy === "accept" ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={Tick02Icon} className="size-4" aria-hidden="true" />
          )}
          Accept offer
        </Button>
        <Button
          variant="secondary"
          disabled={busy != null}
          aria-busy={busy === "decline"}
          onClick={() => {
            setBusy("decline")
            void run(
              () => respondToQuoteAction(orderId, false),
              "Counter-offer declined",
            ).finally(() => setBusy(null))
          }}
        >
          {busy === "decline" ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={Cancel01Icon} className="size-4" aria-hidden="true" />
          )}
          Keep original
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------

export function FittingPanel({
  orderId,
  roundsUsed,
  roundsIncluded,
}: {
  orderId: string
  roundsUsed: number
  roundsIncluded: number
}) {
  const run = useRun()
  const [busy, setBusy] = React.useState<"approve" | "adjust" | null>(null)
  const [note, setNote] = React.useState("")
  const [adjusting, setAdjusting] = React.useState(false)

  return (
    <div className="flex flex-col gap-3">
      <p className="text-small text-muted-foreground">
        Round {roundsUsed + 1} of {roundsIncluded} included adjustment
        {roundsIncluded === 1 ? "" : "s"} — request changes only if something
        doesn&apos;t sit right.
      </p>
      {adjusting ? (
        <Textarea
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 500))}
          placeholder="What needs adjusting? e.g. sleeves a touch shorter"
          aria-label="What needs adjusting"
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy != null}
          aria-busy={busy === "approve"}
          onClick={() => {
            setBusy("approve")
            void run(
              () => fittingResponseAction(orderId, { approved: true }),
              "Fitting approved — the tailor continues",
            ).finally(() => setBusy(null))
          }}
        >
          {busy === "approve" ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={Tick02Icon} className="size-4" aria-hidden="true" />
          )}
          Looks good — continue
        </Button>
        <Button
          variant="secondary"
          disabled={busy != null}
          aria-busy={busy === "adjust"}
          onClick={() => {
            if (!adjusting) {
              setAdjusting(true)
              return
            }
            if (note.trim().length < 3) {
              toast.error("Say what needs adjusting.")
              return
            }
            setBusy("adjust")
            void run(
              () => fittingResponseAction(orderId, { approved: false, note: note.trim() }),
              "Adjustments requested",
            ).finally(() => setBusy(null))
          }}
        >
          {busy === "adjust" ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={MessageCircleWarningIcon} className="size-4" aria-hidden="true" />
          )}
          {adjusting ? "Send adjustment request" : "Needs changes"}
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------

export function DeliveryPanel({
  orderId,
  code,
  autoreleaseHours,
  showCode,
}: {
  orderId: string
  code: string
  autoreleaseHours: number
  showCode: boolean
}) {
  const run = useRun()
  const [busy, setBusy] = React.useState(false)

  return (
    <div className="flex flex-col gap-3">
      {showCode ? (
        <div className="flex flex-col gap-1 rounded-md border border-info/40 bg-info/10 p-3">
          <p className="text-small font-medium text-foreground">
            Your hand-over code
          </p>
          <p className="tnum font-display text-h2 tracking-[0.3em] text-info" aria-label={`Code ${code.split("").join(" ")}`}>
            {code}
          </p>
          <p className="text-xs text-muted-foreground">
            Read this to the tailor when they deliver — it confirms you
            received the garment.
          </p>
        </div>
      ) : null}
      <Button
        size="lg"
        disabled={busy}
        aria-busy={busy}
        onClick={() => {
          setBusy(true)
          void run(
            () => confirmDeliveryAction(orderId),
            "Delivery confirmed — the tailor has been paid from escrow",
          ).finally(() => setBusy(false))
        }}
      >
        {busy ? (
          <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <HugeiconsIcon icon={ShieldCheckIcon} className="size-4" aria-hidden="true" />
        )}
        Received, looks good
      </Button>
      <p className="text-xs text-muted-foreground">
        Confirming releases the money from escrow to the tailor. If you stay
        quiet, it releases automatically after {autoreleaseHours}h — report a
        problem before then if something is wrong.
      </p>
    </div>
  )
}

// ---------------------------------------------------------------------------

export function CancelPanel({ orderId, refundable }: { orderId: string; refundable: boolean }) {
  const run = useRun()
  const [busy, setBusy] = React.useState(false)
  const [reason, setReason] = React.useState("")

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button variant="ghost" size="sm" className="text-muted-foreground">
          Cancel this order
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {refundable ? "Cancel and refund from escrow?" : "Cancel this order?"}
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-3">
              <p>
                {refundable
                  ? "The full amount held in escrow will be returned to you. The tailor will see the cancellation and your reason."
                  : "Nothing has been charged yet. The tailor will see the cancellation and your reason."}
              </p>
              <Textarea
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value.slice(0, 500))}
                placeholder="Why are you cancelling? (shown to the tailor)"
                aria-label="Cancellation reason"
              />
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep the order</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy || reason.trim().length < 3}
            aria-busy={busy}
            onClick={(e) => {
              e.preventDefault() // keep the dialog open while busy
              setBusy(true)
              void run(
                () => cancelOrderAction(orderId, { reason: reason.trim() }),
                refundable ? "Order cancelled — refund on its way from escrow" : "Order cancelled",
              ).finally(() => setBusy(false))
            }}
            className="bg-danger text-white hover:bg-danger/90"
          >
            {busy ? <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" /> : null}
            Cancel order
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
