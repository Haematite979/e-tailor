"use client"

/**
 * Coupon creation form (Step 15, D-080). Economics freeze at creation —
 * the change path is a new code, the retire path is pause. Percent XOR
 * naira amount enforced client-side (zod re-checks server-side).
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { createCouponAction } from "@/app/actions/admin-coupons"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

export function CouponCreateForm() {
  const router = useRouter()
  const [open, setOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [form, setForm] = React.useState({
    code: "",
    mode: "percent" as "percent" | "amount",
    percentOff: "10",
    amountNaira: "2000",
    maxUses: "",
    expiresAt: "",
  })

  async function submit() {
    if (busy) return
    setBusy(true)
    try {
      const res = await createCouponAction({
        code: form.code,
        percentOff: form.mode === "percent" ? Number(form.percentOff) : undefined,
        amountNaira: form.mode === "amount" ? Number(form.amountNaira) : undefined,
        maxUses: form.maxUses ? Number(form.maxUses) : undefined,
        expiresAt: form.expiresAt || undefined,
      })
      if (!res.ok) {
        setError(res.error)
        return
      }
      toast.success(`${form.code.toUpperCase()} is live`)
      setOpen(false)
      setError(null)
      setForm({ ...form, code: "" })
      router.refresh()
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        New coupon
      </Button>
    )
  }

  return (
    <Card className="w-full">
      <CardHeader className="pb-3">
        <CardTitle>New coupon</CardTitle>
        <CardDescription>
          Platform-funded — the discount comes off the customer's payment and
          the tailor is topped up to full value at release.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Code" htmlFor="coupon-code">
            <Input
              id="coupon-code"
              value={form.code}
              onChange={(e) => {
                setForm({ ...form, code: e.target.value.toUpperCase() })
                setError(null)
              }}
              placeholder="E.g. SZN15"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              className="font-mono uppercase"
            />
          </Field>
          <Field label="Discount type" htmlFor="coupon-mode">
            <select
              id="coupon-mode"
              value={form.mode}
              onChange={(e) => setForm({ ...form, mode: e.target.value as "percent" | "amount" })}
              className="h-9 rounded-md border border-border bg-surface px-3 text-small text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <option value="percent">Percent off</option>
              <option value="amount">Naira off</option>
            </select>
          </Field>
          {form.mode === "percent" ? (
            <Field label="Percent (1–90)" htmlFor="coupon-percent">
              <Input
                id="coupon-percent"
                type="number"
                min={1}
                max={90}
                value={form.percentOff}
                onChange={(e) => setForm({ ...form, percentOff: e.target.value })}
              />
            </Field>
          ) : (
            <Field label="Naira off (whole)" htmlFor="coupon-amount">
              <Input
                id="coupon-amount"
                type="number"
                min={1}
                value={form.amountNaira}
                onChange={(e) => setForm({ ...form, amountNaira: e.target.value })}
              />
            </Field>
          )}
          <Field label="Max uses (optional)" htmlFor="coupon-max">
            <Input
              id="coupon-max"
              type="number"
              min={1}
              placeholder="Unlimited"
              value={form.maxUses}
              onChange={(e) => setForm({ ...form, maxUses: e.target.value })}
            />
          </Field>
          <Field label="Expires (optional)" htmlFor="coupon-expiry">
            <Input
              id="coupon-expiry"
              type="date"
              value={form.expiresAt}
              onChange={(e) => setForm({ ...form, expiresAt: e.target.value })}
            />
          </Field>
        </div>
        {error ? (
          <p className="text-small text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy || form.code.trim().length < 4}>
            {busy ? "Creating…" : "Create coupon"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
