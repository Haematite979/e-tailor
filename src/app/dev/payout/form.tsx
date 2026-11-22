"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { devSimulatePayoutAction } from "@/app/dev/payout/actions"
import { HugeiconsIcon } from "@hugeicons/react"
import { AlertCircleIcon, LoaderCircleIcon, Undo03Icon } from "@hugeicons/core-free-icons"

/**
 * Simulator buttons (dev-only page). "failed" exercises the
 * transfer.failed webhook path (reservation reversed, retry policy
 * armed); "reversed" only appears on settled payouts via the page's
 * context (clawback path).
 */
export function DevPayoutForm({ reference }: { reference: string }) {
  const [pending, setPending] = useState<"success" | "failed" | "reversed" | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function run(outcome: "success" | "failed" | "reversed") {
    if (pending) return // double-submit guard (spec 12.3)
    setPending(outcome)
    setError(null)
    const res = await devSimulatePayoutAction(reference, outcome)
    if (res.ok) {
      window.location.reload()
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
          aria-label="Simulate a successful bank transfer"
        >
          {pending === "success" ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={AlertCircleIcon} className="size-4" aria-hidden="true" />
          )}
          {pending === "success" ? "Settling…" : "Settle (simulate success)"}
        </Button>
        <Button
          variant="secondary"
          className="h-11 flex-1"
          onClick={() => run("failed")}
          disabled={pending !== null}
          aria-label="Simulate a failed bank transfer"
        >
          {pending === "failed" ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={Undo03Icon} className="size-4" aria-hidden="true" />
          )}
          {pending === "failed" ? "Failing…" : "Simulate failure"}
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
