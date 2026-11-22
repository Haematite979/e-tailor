"use client"

/**
 * Tailor-side status steps and delivery hand-over (Step 10, spec 3.5/3.10).
 *
 * - StepButton: the simple pipeline moves (start work after payment,
 *   invite to fitting, finish). One confirm-free click; the server
 *   re-checks the status gate.
 * - DeliverPanel: READY_FOR_DELIVERY → DELIVERED. TAILOR_DELIVERY
 *   hand-overs require the 6-digit code from the customer's order page
 *   (spec 3.10 proof of delivery); shop pick-up/drop-off skips it.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { markDeliveredAction, orderStepAction } from "@/app/actions/order-tailor"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { HugeiconsIcon } from "@hugeicons/react"
import { LoaderCircleIcon, PackageCheckIcon, PartyPopperIcon, PlayIcon, ScissorsIcon } from "@hugeicons/core-free-icons"

async function run(
  router: ReturnType<typeof useRouter>,
  fn: () => Promise<{ ok: boolean; error?: string }>,
  success: string,
) {
  const res = await fn()
  if (res.ok) {
    toast.success(success)
    router.refresh()
  } else {
    toast.error(res.error)
  }
}

export function StepButton({
  orderId,
  step,
  label,
  success,
  icon,
  variant = "primary",
}: {
  orderId: string
  step: "start" | "fitting" | "finish"
  label: string
  success: string
  icon: "play" | "scissors" | "party"
  variant?: "primary" | "secondary"
}) {
  const router = useRouter()
  const [busy, setBusy] = React.useState(false)
  const Icon =
    icon === "play" ? PlayIcon : icon === "scissors" ? ScissorsIcon : PartyPopperIcon

  return (
    <Button
      variant={variant}
      disabled={busy}
      aria-busy={busy}
      onClick={async () => {
        if (busy) return
        setBusy(true)
        try {
          await run(router, () => orderStepAction(orderId, step), success)
        } finally {
          setBusy(false)
        }
      }}
    >
      {busy ? <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" /> : <HugeiconsIcon icon={Icon} className="size-4" aria-hidden="true" />}
      {label}
    </Button>
  )
}

export function DeliverPanel({
  orderId,
  requiresCode,
  autoreleaseHours,
}: {
  orderId: string
  requiresCode: boolean
  autoreleaseHours: number
}) {
  const router = useRouter()
  const [code, setCode] = React.useState("")
  const [busy, setBusy] = React.useState(false)

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault()
        if (busy) return
        if (requiresCode && !/^\d{6}$/.test(code)) {
          toast.error("Enter the 6-digit code from the customer's order page.")
          return
        }
        setBusy(true)
        try {
          await run(
            router,
            () => markDeliveredAction(orderId, requiresCode ? code : undefined),
            "Marked delivered — escrow releases after the confirmation window",
          )
        } finally {
          setBusy(false)
        }
      }}
    >
      {requiresCode ? (
        <Field
          label="Customer's confirmation code"
          htmlFor="deliver-code"
          hint="Ask the customer to open their order page and read the 6-digit code aloud — it proves the hand-over happened."
        >
          <Input
            id="deliver-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, ""))}
            placeholder="000000"
            className="tnum w-32 text-center text-h3 tracking-[0.3em]"
          />
        </Field>
      ) : (
        <p className="text-small text-muted-foreground">
          Hand the garment over at your shop, then mark it delivered — escrow
          releases to you {autoreleaseHours}h later unless the customer reports
          a problem.
        </p>
      )}
      <Button type="submit" disabled={busy} aria-busy={busy}>
        {busy ? (
          <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <HugeiconsIcon icon={PackageCheckIcon} className="size-4" aria-hidden="true" />
        )}
        {requiresCode ? "Verify code & mark delivered" : "Mark delivered"}
      </Button>
    </form>
  )
}
