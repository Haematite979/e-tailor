"use client"

/**
 * Default-commission editor (Step 15, D-081). Percent input (whole
 * 0.1% steps) + hold-to-confirm; the resolution chain is printed beside
 * the field so the operator sees exactly what wins.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import {
  clearDefaultCommissionAction,
  setDefaultCommissionAction,
} from "@/app/actions/admin-fees"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { HoldConfirmButton } from "@/components/hold-confirm-button"
import { Input } from "@/components/ui/input"

export function DefaultCommissionForm({
  currentBps,
  currentSource,
}: {
  currentBps: number
  currentSource: "setting" | "env" | "default"
}) {
  const router = useRouter()
  const [percent, setPercent] = React.useState((currentBps / 100).toFixed(1))
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  async function save() {
    if (busy) return
    const bps = Math.round(Number(percent) * 100)
    if (!Number.isFinite(bps) || bps < 0 || bps > 5000 || !Number.isInteger(bps)) {
      setError("Enter a whole percent between 0 and 50 (one decimal max).")
      return
    }
    setBusy(true)
    try {
      const res = await setDefaultCommissionAction({ bps })
      if (!res.ok) {
        setError(res.error)
        return
      }
      toast.success(`Default commission set to ${percent}% — affects the next release, never frozen fees`)
      router.refresh()
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  async function clear() {
    if (busy) return
    setBusy(true)
    try {
      const res = await clearDefaultCommissionAction()
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success("Override removed — env/default resolution applies")
      router.refresh()
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle>Platform default</CardTitle>
        <CardDescription>
          Resolution order: tailor override → this setting → env
          (DEFAULT_COMMISSION_BPS) → 10% hard default. Currently resolving
          from{" "}
          <span className="font-medium text-foreground">
            {currentSource === "setting" ? "this setting" : currentSource === "env" ? "the env var" : "the hard default"}
          </span>
          .
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Field label="Default commission (%)" htmlFor="default-bps">
          <Input
            id="default-bps"
            type="number"
            min={0}
            max={50}
            step={0.1}
            value={percent}
            onChange={(e) => {
              setPercent(e.target.value)
              setError(null)
            }}
            className="max-w-[160px]"
          />
        </Field>
        {error ? (
          <p className="text-small text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <p className="text-small text-muted-foreground">
          Applies to releases and rulings from now on. Fees already frozen on
          order rows never change.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <HoldConfirmButton
            label={`Set ${(Number(percent) || 0).toFixed(1)}%`}
            onConfirm={() => void save()}
            disabled={busy}
          />
          {currentSource === "setting" ? (
            <Button variant="ghost" onClick={() => void clear()} disabled={busy}>
              Remove override
            </Button>
          ) : null}
        </div>
      </CardContent>
    </Card>
  )
}
