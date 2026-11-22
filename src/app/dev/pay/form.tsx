"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { devSimulatePaymentAction } from "@/app/dev/pay/actions"
import { HugeiconsIcon } from "@hugeicons/react"
import { AlertCircleIcon, CreditCardIcon, LoaderCircleIcon } from "@hugeicons/core-free-icons"

/**
 * Simulator buttons (dev-only page). Outcome "failed" exercises the
 * provider-failure webhook path; both redirect back to the order page.
 */
export function DevPayForm({ reference }: { reference: string }) {
  const [pending, setPending] = useState<"success" | "failed" | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(outcome: "success" | "failed") {
    if (pending) return // double-submit guard (spec 12.3)
    setPending(outcome)
    setError(null)
    const res = await devSimulatePaymentAction(reference, outcome)
    if (res.ok) {
      window.location.href = res.redirect
    } else {
      setError(res.error)
      setPending(null)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          className="h-11 flex-1"
          onClick={() => run("success")}
          disabled={pending !== null}
          aria-label="Simulate a successful payment"
        >
          {pending === "success" ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={CreditCardIcon} className="size-4" aria-hidden="true" />
          )}
          Pay {pending === "success" ? "…" : "(simulate success)"}
        </Button>
        <Button
          variant="secondary"
          className="h-11 flex-1"
          onClick={() => run("failed")}
          disabled={pending !== null}
          aria-label="Simulate a failed payment"
        >
          {pending === "failed" ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={AlertCircleIcon} className="size-4" aria-hidden="true" />
          )}
          Simulate failure
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      ) : null}
    </div>
  )
}
