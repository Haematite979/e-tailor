"use client"

/**
 * Per-tailor commission override editor (Step 15, D-081, spec 3.12
 * "commission rules per category or per tailor tier" — per-tailor is
 * the v1 basis; category fees are deferred, D-081).
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { setTailorCommissionAction } from "@/app/actions/admin-fees"
import { Button } from "@/components/ui/button"

export function TailorOverrideInput({
  tailorId,
  commissionBps,
}: {
  tailorId: string
  commissionBps: number | null
}) {
  const router = useRouter()
  const [value, setValue] = React.useState(
    commissionBps !== null ? (commissionBps / 100).toFixed(1) : "",
  )
  const [busy, setBusy] = React.useState(false)

  async function save(next: string) {
    if (busy) return
    const bps = next.trim() === "" ? null : Math.round(Number(next) * 100)
    if (bps !== null && (!Number.isFinite(bps) || bps < 0 || bps > 5000 || !Number.isInteger(bps))) {
      toast.error("Enter a whole percent between 0 and 50, or clear it.")
      return
    }
    setBusy(true)
    try {
      const res = await setTailorCommissionAction({ tailorId, bps })
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success(bps === null ? "Override cleared — platform default applies" : "Override saved")
      router.refresh()
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="flex items-center gap-1.5">
      <input
        type="number"
        min={0}
        max={50}
        step={0.1}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="default"
        aria-label="Commission override percent"
        disabled={busy}
        className="h-8 w-20 rounded-md border border-border bg-surface px-2 text-right text-small text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      />
      <span className="text-small text-muted-foreground">%</span>
      <Button
        variant="ghost"
        size="sm"
        disabled={busy || (commissionBps !== null && value === (commissionBps / 100).toFixed(1)) || (commissionBps === null && value.trim() === "")}
        onClick={() => void save(value)}
      >
        Save
      </Button>
    </span>
  )
}
