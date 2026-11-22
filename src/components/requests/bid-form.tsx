"use client"

/**
 * Tailor-side bid form + withdraw (D-112). One bid per tailor per request:
 * submitting while a PENDING bid exists UPDATES it in place (the customer
 * is told it changed), so refining an offer doesn't spam the thread.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { submitBidAction, withdrawBidAction } from "@/app/actions/requests"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { parseMoneyToMinor, formatMoney } from "@/lib/format"
import { HugeiconsIcon } from "@hugeicons/react"
import { LoaderCircleIcon, Sent02Icon, Undo03Icon } from "@hugeicons/core-free-icons"

export function BidForm({
  requestId,
  initial,
}: {
  requestId: string
  /** Existing PENDING bid — presence switches the copy into edit mode. */
  initial?: { amountMinor: number; turnaroundDays: number; note: string | null }
}) {
  const router = useRouter()
  const [amount, setAmount] = React.useState(
    initial ? formatMoney(initial.amountMinor).replace("₦", "") : "",
  )
  const [days, setDays] = React.useState(initial ? String(initial.turnaroundDays) : "")
  const [note, setNote] = React.useState(initial?.note ?? "")
  const [busy, setBusy] = React.useState(false)

  async function submit() {
    if (busy) return
    const amountMinor = parseMoneyToMinor(amount)
    if (amountMinor == null) {
      toast.error("Enter your price — e.g. 32,500.")
      return
    }
    const turnaroundDays = Number.parseInt(days, 10)
    if (!Number.isInteger(turnaroundDays) || turnaroundDays < 1 || turnaroundDays > 90) {
      toast.error("Turnaround must be between 1 and 90 days.")
      return
    }
    setBusy(true)
    try {
      const res = await submitBidAction(requestId, {
        amountMinor,
        turnaroundDays,
        note: note.trim() || undefined,
      })
      if (res.ok) {
        toast.success(initial ? "Bid updated — the customer has been told" : "Bid sent — the customer has been notified")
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
        void submit()
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Your price" htmlFor="bid-amount" hint="All-in, in naira, for the job as described.">
          <Input
            id="bid-amount"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="₦32,500"
          />
        </Field>
        <Field label="Turnaround (days)" htmlFor="bid-days" hint="From acceptance to hand-over.">
          <Input
            id="bid-days"
            inputMode="numeric"
            value={days}
            onChange={(e) => setDays(e.target.value.replace(/[^\d]/g, "").slice(0, 3))}
            placeholder="10"
          />
        </Field>
      </div>
      <Field label="Note (optional)" htmlFor="bid-note" hint="Fabric source, questions, what's included.">
        <Textarea
          id="bid-note"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 500))}
          placeholder="e.g. Price includes lining; I can source the lace at Costello if you'd rather not."
        />
      </Field>
      <Button type="submit" disabled={busy} aria-busy={busy} className="self-start">
        {busy ? <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" /> : <HugeiconsIcon icon={Sent02Icon} className="size-4" aria-hidden="true" />}
        {initial ? "Update my bid" : "Send my bid"}
      </Button>
    </form>
  )
}

export function WithdrawBidButton({ requestId }: { requestId: string }) {
  const router = useRouter()
  const [armed, setArmed] = React.useState(false)
  const [busy, setBusy] = React.useState(false)

  async function withdraw() {
    if (busy) return
    setBusy(true)
    try {
      const res = await withdrawBidAction(requestId)
      if (res.ok) {
        toast.success("Bid withdrawn — you can re-bid while the brief is open")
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
        <HugeiconsIcon icon={Undo03Icon} className="size-4" aria-hidden="true" /> Withdraw bid
      </Button>
    )
  }

  return (
    <div className="flex items-center gap-2" role="group" aria-label="Confirm withdraw">
      <Button size="sm" variant="destructive" disabled={busy} onClick={() => void withdraw()} aria-busy={busy}>
        {busy ? <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" /> : null}
        Withdraw it?
      </Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setArmed(false)}>
        Keep my bid
      </Button>
    </div>
  )
}
