"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { HoldConfirmButton } from "@/components/hold-confirm-button"
import { parseMoneyToMinor } from "@/lib/format"
import { requestPayoutAction } from "@/app/actions/payouts"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowDownToLineIcon, BanknoteIcon, Edit02Icon, LoaderCircleIcon } from "@hugeicons/core-free-icons"

/**
 * Request a payout (spec 3.6: on-demand above minimum; spec Section 8:
 * hold-to-confirm the first payout to a new bank account).
 */
export function RequestPayoutForm({
  availableMinor,
  minMinor,
  currency,
  holdToConfirm,
}: {
  availableMinor: number
  minMinor: number
  currency: string
  /** True when this bank has never received a payout — spec §8 hold. */
  holdToConfirm: boolean
}) {
  const router = useRouter()
  const [amount, setAmount] = React.useState("")
  const [reason, setReason] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const canAfford = availableMinor >= minMinor

  function submit() {
    if (pending) return // double-submit guard (spec 12.3)
    const amountMinor = parseMoneyToMinor(amount)
    if (amountMinor === null) {
      setError("Enter an amount, e.g. 5000.")
      return
    }
    if (amountMinor < minMinor) {
      setError(`The minimum payout is ₦${(minMinor / 100).toLocaleString("en-NG")}.`)
      return
    }
    if (amountMinor > availableMinor) {
      setError("That's more than your available balance.")
      return
    }
    setPending(true)
    setError(null)
    void requestPayoutAction({ amountMinor, reason: reason.trim() || undefined }).then((res) => {
      if (res.ok) {
        router.refresh()
        setAmount("")
        setReason("")
      } else {
        setError(res.error)
      }
      setPending(false)
    })
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="payout-amount">Amount (₦)</Label>
          <Input
            id="payout-amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder="5000"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            disabled={pending || !canAfford}
            aria-describedby="payout-amount-hint"
          />
          <p id="payout-amount-hint" className="text-small text-muted-foreground">
            Minimum ₦{(minMinor / 100).toLocaleString("en-NG")} · Available{" "}
            {(availableMinor / 100).toLocaleString("en-NG", { style: "currency", currency, maximumFractionDigits: 0 })}
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="payout-reason">Note (optional)</Label>
          <Input
            id="payout-reason"
            autoComplete="off"
            placeholder="e.g. Rent savings"
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={pending || !canAfford}
          />
          <p className="text-small text-muted-foreground">Shown on your statement.</p>
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}

      {!canAfford ? (
        <p className="text-small text-muted-foreground">
          You need at least ₦{(minMinor / 100).toLocaleString("en-NG")} available to request a
          payout. Complete orders to grow your balance.
        </p>
      ) : holdToConfirm ? (
        <div className="flex flex-col gap-1.5">
          <HoldConfirmButton
            label="Hold to request payout"
            holdLabel="Holding… this is your first payout to this bank account"
            confirmLabel="Release to confirm"
            onConfirm={submit}
            disabled={pending}
          />
          <p className="text-small text-muted-foreground">
            First payout to a new bank account — hold for 2 seconds to confirm the details are
            right.
          </p>
        </div>
      ) : (
        <Button type="submit" disabled={pending} className="h-11 sm:w-fit sm:px-6">
          {pending ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={ArrowDownToLineIcon} className="size-4" aria-hidden="true" />
          )}
          {pending ? "Requesting…" : "Request payout"}
        </Button>
      )}
    </form>
  )
}

/**
 * Inline payout-bank updater (Step 13): banks change in real life, and a
 * terminally failed payout must have a recovery path. Uses the same
 * server action as onboarding — name-verified, recipient created.
 */
export function BankUpdateForm({
  currentBank,
  currentLast4,
  banks,
  addLabel = false,
}: {
  currentBank: string
  currentLast4: string | null
  banks: { code: string; name: string }[]
  /** True when no bank exists yet — the trigger says "Add", not "Change". */
  addLabel?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = React.useState(false)
  const [bankCode, setBankCode] = React.useState("")
  const [accountNumber, setAccountNumber] = React.useState("")
  const [accountName, setAccountName] = React.useState("")
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [done, setDone] = React.useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (pending) return
    setPending(true)
    setError(null)
    const { saveBankAction } = await import("@/app/actions/onboarding")
    const res = await saveBankAction({ bankCode, accountNumber, accountName })
    if (res.ok) {
      setDone(true)
      setOpen(false)
      setBankCode("")
      setAccountNumber("")
      setAccountName("")
      router.refresh()
    } else {
      setError(res.error)
    }
    setPending(false)
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 text-small font-medium text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <HugeiconsIcon icon={Edit02Icon} className="size-3.5" aria-hidden="true" />
        {done ? "Bank updated" : addLabel ? "Add bank" : "Change bank"}
      </button>
    )
  }

  return (
    <form className="flex flex-col gap-3 rounded-md border border-border bg-surface-2 p-4" onSubmit={submit}>
      <p className="text-small text-muted-foreground">
        Current: {currentBank} ····{currentLast4 ?? "????"}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bank-code">Bank</Label>
          <select
            id="bank-code"
            required
            value={bankCode}
            onChange={(e) => setBankCode(e.target.value)}
            className="h-11 rounded-md border border-input bg-surface px-3 text-body text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <option value="">Choose…</option>
            {banks.map((b) => (
              <option key={b.code} value={b.code}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bank-number">Account number</Label>
          <Input
            id="bank-number"
            inputMode="numeric"
            autoComplete="off"
            required
            minLength={10}
            maxLength={10}
            value={accountNumber}
            onChange={(e) => setAccountNumber(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="bank-name">Account name</Label>
          <Input
            id="bank-name"
            autoComplete="off"
            required
            minLength={3}
            maxLength={100}
            value={accountName}
            onChange={(e) => setAccountName(e.target.value)}
          />
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={pending} className="h-11">
          {pending ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={BanknoteIcon} className="size-4" aria-hidden="true" />
          )}
          {pending ? "Verifying…" : "Save bank"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="h-11"
          onClick={() => {
            setOpen(false)
            setError(null)
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  )
}
