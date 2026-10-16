"use client"

import { useState } from "react"
import { Loader2Icon, ShieldCheckIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { initiateEscrowPaymentAction } from "@/app/actions/payments"

/**
 * Pay-into-escrow CTA on the order page (Step 9). The server action
 * re-reads the amount and ownership; this component only disables +
 * redirects (double-submit guard, spec 12.3).
 */
export function PayEscrowButton({ orderId }: { orderId: string }) {
  const [pending, setPending] = useState(false)

  async function pay() {
    if (pending) return
    setPending(true)
    const res = await initiateEscrowPaymentAction(orderId)
    if (res.ok) {
      window.location.href = res.authorizationUrl // provider checkout / dev sim
    } else {
      toast.error(res.error)
      setPending(false)
    }
  }

  return (
    <Button size="lg" className="h-12" onClick={pay} disabled={pending} aria-busy={pending}>
      {pending ? (
        <Loader2Icon className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        <ShieldCheckIcon className="size-4" aria-hidden="true" />
      )}
      {pending ? "Starting payment…" : "Pay into escrow"}
    </Button>
  )
}
