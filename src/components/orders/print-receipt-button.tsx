"use client"

import { Button } from "@/components/ui/button"
import { HugeiconsIcon } from "@hugeicons/react"
import { PrinterIcon } from "@hugeicons/core-free-icons"

/**
 * "Print receipt" (Step 13, spec 3.6). Toggles `print-receipt` on <body>,
 * which the print stylesheet pairs with [data-receipt] to print only the
 * receipt card — the page itself stays untouched on screen. The class is
 * removed after the print dialog closes (or is cancelled) so a later
 * Ctrl+P prints the whole page normally.
 */
export function PrintReceiptButton({ label = "Print receipt" }: { label?: string }) {
  function print() {
    const body = document.body
    if (body.classList.contains("print-receipt")) return
    body.classList.add("print-receipt")
    const cleanup = () => {
      body.classList.remove("print-receipt")
      window.removeEventListener("afterprint", cleanup)
    }
    window.addEventListener("afterprint", cleanup)
    window.print()
    // Safari fires afterprint unreliably — belt and braces.
    window.setTimeout(cleanup, 1_000)
  }

  return (
    <Button type="button" variant="secondary" className="h-11" data-print-hide onClick={print}>
      <HugeiconsIcon icon={PrinterIcon} className="size-4" aria-hidden="true" />
      {label}
    </Button>
  )
}
