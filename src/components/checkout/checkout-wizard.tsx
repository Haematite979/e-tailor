"use client"

/**
 * Checkout wizard (Step 8, spec Sections 2/3.4/3.10/9): measurements →
 * fulfilment → review, per tailor. Steps slide 200ms ease-out in the
 * direction of travel (.form-step); progress persists in
 * sessionStorage so a refresh mid-checkout loses nothing (the server
 * re-validates everything at placement regardless — the draft is a
 * convenience, never a source of truth). Money is integer kobo
 * end-to-end; the payment itself is Step 9, so the final screen states
 * clearly what happens next (escrow after acceptance, spec 3.6).
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { previewCouponAction } from "@/app/actions/coupons"
import { placeOrderAction } from "@/app/actions/orders"
import { AddressForm } from "@/components/account/address-form"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { FULFILMENT_OPTIONS, measurementInfo } from "@/lib/catalog"
import type { CartGroup } from "@/lib/cart"
import { useCartCount } from "@/lib/cart-store"
import { formatMoney } from "@/lib/format"
import { cmToDisplay, displayToCm, type MeasurementUnit } from "@/lib/measurements"
import type { FulfilmentMethod } from "@/lib/types"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  ArrowLeft02Icon,
  BadgeCheckIcon,
  Location01Icon,
  ShieldCheckIcon,
  Tag01Icon,
  Tick02Icon,
  TruckIcon,
} from "@hugeicons/core-free-icons"

export type CheckoutProfile = {
  id: string
  label: string
  unit: MeasurementUnit
  data: Record<string, number>
  version: number
}

export type CheckoutAddress = {
  id: string
  line1: string
  city: string
  state: string
  phone: string
  isDefault: boolean
}

const STEPS = [
  { key: "measurements", label: "Measurements" },
  { key: "fulfilment", label: "Delivery" },
  { key: "review", label: "Review" },
] as const

type Draft = {
  step: number
  profileId: string | null
  label: string
  unit: MeasurementUnit
  values: Record<string, string>
  saveAsProfile: boolean
  fulfilment: FulfilmentMethod | null
  addressId: string | null
  // Applied promo (Step 15, D-080) — the server's judgement is stored
  // verbatim; placement re-judges so a stale preview can't freeze a
  // wrong discount.
  coupon: { code: string; description: string; discountMinor: number } | null
}

export function CheckoutWizard({
  group,
  profiles,
  addresses: initialAddresses,
}: {
  group: CartGroup
  profiles: CheckoutProfile[]
  addresses: CheckoutAddress[]
}) {
  const router = useRouter()
  const setCartCount = useCartCount((s) => s.setCount)
  const storageKey = `checkout:draft:${group.tailor.slug}`

  const [addresses, setAddresses] = React.useState(initialAddresses)
  const [dir, setDir] = React.useState<"forward" | "back">("forward")
  const [addingAddress, setAddingAddress] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [couponInput, setCouponInput] = React.useState("")
  const [couponChecking, setCouponChecking] = React.useState(false)
  const [couponError, setCouponError] = React.useState<string | null>(null)

  const [draft, setDraft] = React.useState<Draft>(() => ({
    step: 0,
    profileId: profiles[0]?.id ?? null,
    label: profiles[0]?.label ?? "Me",
    unit: profiles[0]?.unit ?? "cm",
    values: prefill(profiles[0] ?? null, "cm"),
    saveAsProfile: false,
    fulfilment: null,
    addressId: initialAddresses.find((a) => a.isDefault)?.id ?? null,
    coupon: null,
  }))

  // Restore a mid-checkout draft (sessionStorage only — server still
  // re-validates at placement).
  React.useEffect(() => {
    try {
      const raw = sessionStorage.getItem(storageKey)
      if (!raw) return
      const saved = JSON.parse(raw) as Draft
      if (saved && typeof saved.step === "number" && saved.step >= 0 && saved.step < 3) {
        setDir("forward")
        setDraft({ ...saved, coupon: saved.coupon ?? null })
      }
    } catch {
      /* corrupted draft — start fresh */
    }
  }, [])

  React.useEffect(() => {
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(draft))
    } catch {
      /* storage full/blocked — persistence is best-effort */
    }
  }, [draft, storageKey])

  function patch(next: Partial<Draft>) {
    setDraft((prev) => ({ ...prev, ...next }))
  }

  function goStep(next: number) {
    setDir(next > draft.step ? "forward" : "back")
    patch({ step: next })
    // Move focus to the step heading for keyboard users.
    window.requestAnimationFrame(() => {
      document.getElementById("checkout-step-heading")?.focus()
    })
  }

  // ------------------------------------------------------------------ step 1

  function pickProfile(id: string | null) {
    const profile = profiles.find((p) => p.id === id) ?? null
    setDraft((prev) => ({
      ...prev,
      profileId: id,
      label: profile?.label ?? "Me",
      unit: profile?.unit ?? prev.unit,
      values: prefill(profile, prev.unit),
      saveAsProfile: false,
    }))
  }

  function switchUnit(next: MeasurementUnit) {
    if (next === draft.unit) return
    setDraft((prev) => {
      const values: Record<string, string> = {}
      for (const [key, display] of Object.entries(prev.values)) {
        const cm = displayToCm(display, prev.unit)
        values[key] = cm === null ? "" : cmToDisplay(cm, next)
      }
      return { ...prev, unit: next, values }
    })
  }

  function stepField(key: string, direction: 1 | -1) {
    const stepSize = draft.unit === "cm" ? 1 : 0.25
    const current = Number.parseFloat(draft.values[key]?.replace(",", ".") ?? "")
    const base = Number.isFinite(current) ? current : 0
    const next = Math.max(0, Math.round((base + direction * stepSize) * 100) / 100)
    setFieldValue(key, String(next))
  }

  function setFieldValue(key: string, raw: string) {
    // Length values are short numerics; text answers (garment type,
    // damage details) carry up to 200 characters.
    const max = measurementInfo(key).kind === "text" ? 200 : 8
    setDraft((prev) => ({
      ...prev,
      values: { ...prev.values, [key]: raw.slice(0, max) },
    }))
    setErrors((prev) => {
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  function validateMeasurements(): boolean {
    const next: Record<string, string> = {}
    if (draft.label.trim().length === 0) next.label = "Say who this order is for."
    for (const field of group.requiredFields) {
      const info = measurementInfo(field)
      const raw = draft.values[field]?.trim()
      if (!raw) {
        next[field] = `${info.label} is required.`
        continue
      }
      if (info.kind === "length" && displayToCm(raw, draft.unit) === null) {
        next[field] = draft.unit === "cm" ? "20–300 cm." : "8–118 in."
      }
    }
    setErrors(next)
    if (Object.keys(next).length > 0) return false
    return true
  }

  // ------------------------------------------------------------------ step 2

  const availableMethods = group.availableMethods
  const methodCards = FULFILMENT_OPTIONS.filter(
    (o) => availableMethods.includes(o.value) && o.available,
  )

  function validateFulfilment(): boolean {
    const next: Record<string, string> = {}
    if (!draft.fulfilment) next.fulfilment = "Pick how the work gets to you."
    if (draft.fulfilment === "TAILOR_DELIVERY" && !draft.addressId) {
      next.address = "Pick a delivery address (or add one)."
    }
    setErrors(next)
    return Object.keys(next).length === 0
  }

  // ------------------------------------------------------------------ submit

  async function applyCoupon() {
    if (couponChecking) return
    const code = couponInput.trim()
    if (code.length < 3) {
      setCouponError("Enter a promo code.")
      return
    }
    setCouponChecking(true)
    setCouponError(null)
    try {
      const res = await previewCouponAction({ tailorSlug: group.tailor.slug, code })
      if (!res.ok) {
        setCouponError(res.error)
        return
      }
      patch({ coupon: { code: res.code, description: res.description, discountMinor: res.discountMinor } })
      setCouponInput("")
    } catch {
      setCouponError("Network error — try again.")
    } finally {
      setCouponChecking(false)
    }
  }

  function removeCoupon() {
    patch({ coupon: null })
    setCouponError(null)
  }

  async function placeOrder() {
    if (submitting) return // double-submit protection (Section 12.3)
    if (!draft.fulfilment) {
      goStep(1)
      return
    }
    setSubmitting(true)
    try {
      const data: Record<string, number | string> = {}
      for (const field of group.requiredFields) {
        const info = measurementInfo(field)
        if (info.kind === "length") {
          const cm = displayToCm(draft.values[field]?.trim() ?? "", draft.unit)
          if (cm !== null) data[field] = cm
        } else {
          data[field] = (draft.values[field] ?? "").trim().slice(0, 200)
        }
      }

      const res = await placeOrderAction({
        tailorSlug: group.tailor.slug,
        measurement: {
          label: draft.label.trim() || "Me",
          unit: "cm",
          data,
          sourceProfileId: draft.profileId,
          saveAsProfile: draft.saveAsProfile && !draft.profileId,
        },
        fulfilment: draft.fulfilment,
        addressId: draft.fulfilment === "TAILOR_DELIVERY" ? draft.addressId : null,
        couponCode: draft.coupon?.code ?? null,
      })

      if (!res.ok) {
        toast.error(res.error)
        setSubmitting(false)
        return
      }

      try {
        sessionStorage.removeItem(storageKey)
      } catch {
        /* best-effort */
      }
      setCartCount(res.count)
      toast.success(`Order ${res.number} placed`)
      router.push(`/account/orders/${res.orderId}?placed=1`)
    } catch {
      toast.error("Network error — try again.")
      setSubmitting(false)
    }
  }

  // ------------------------------------------------------------------ render

  const selectedAddress = addresses.find((a) => a.id === draft.addressId) ?? null

  return (
    <div className="flex flex-col gap-6">
      {/* Progress */}
      <ol className="flex items-center gap-2" aria-label="Checkout steps">
        {STEPS.map((s, i) => {
          const state = i < draft.step ? "done" : i === draft.step ? "current" : "todo"
          return (
            <li key={s.key} className="flex items-center gap-2">
              <span
                aria-current={state === "current" ? "step" : undefined}
                className={`flex size-7 items-center justify-center rounded-full border text-xs font-semibold tnum ${
                  state === "done"
                    ? "border-success bg-success text-success-contrast"
                    : state === "current"
                      ? "border-accent bg-accent text-accent-contrast"
                      : "border-border bg-surface text-muted-foreground"
                }`}
              >
                {state === "done" ? <HugeiconsIcon icon={Tick02Icon} className="size-3.5" aria-hidden="true" /> : i + 1}
              </span>
              <span
                className={`text-small ${state === "todo" ? "text-muted-foreground" : "font-medium text-foreground"}`}
              >
                {s.label}
              </span>
              {i < STEPS.length - 1 ? (
                <span aria-hidden="true" className="mx-1 h-px w-6 bg-border sm:w-10" />
              ) : null}
            </li>
          )
        })}
      </ol>

      {/* Mobile summary bar (spec 6: sticky primary action) */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm lg:hidden">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3 px-1">
          <p className="flex min-w-0 flex-col">
            <span className="truncate text-small font-medium text-foreground">
              {group.tailor.businessName}
            </span>
            <span className="tnum text-small text-muted-foreground">
              {formatMoney(group.subtotalMinor - (draft.coupon?.discountMinor ?? 0))} · escrow-protected
            </span>
          </p>
          {draft.step === 2 ? (
            <Button onClick={() => void placeOrder()} disabled={submitting}>
              {submitting ? "Placing…" : "Place order"}
            </Button>
          ) : (
            <Button
              onClick={() => {
                const ok = draft.step === 0 ? validateMeasurements() : validateFulfilment()
                if (ok) goStep(draft.step + 1)
              }}
            >
              Continue
            </Button>
          )}
        </div>
      </div>

      {/* Steps */}
      <div className="pb-24 lg:pb-0">
        {draft.step === 0 ? (
          <section className="form-step" data-dir={dir} aria-labelledby="checkout-step-heading">
            <h2 id="checkout-step-heading" tabIndex={-1} className="sr-only">
              Measurements
            </h2>
            <Card>
              <CardContent className="flex flex-col gap-5 p-4 sm:p-6">
                <div className="flex flex-col gap-1">
                  <h3 className="font-display text-h3">Measurements</h3>
                  <p className="text-small text-muted-foreground">
                    {group.tailor.businessName} needs these for everything in
                    this cart. They are frozen into the order — later profile
                    edits change nothing.
                  </p>
                </div>

                {/* Profile picker */}
                {profiles.length > 0 ? (
                  <div role="radiogroup" aria-label="Measurement profile" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {profiles.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        role="radio"
                        aria-checked={draft.profileId === p.id}
                        onClick={() => pickProfile(p.id)}
                        className={`pressable flex flex-col items-start gap-1 rounded-md border p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                          draft.profileId === p.id
                            ? "border-accent bg-accent/5 ring-1 ring-accent/40"
                            : "border-border bg-surface"
                        }`}
                      >
                        <span className="font-medium text-foreground">{p.label}</span>
                        <span className="text-small text-muted-foreground">
                          {Object.keys(p.data).length} measurements · {p.unit}
                        </span>
                      </button>
                    ))}
                    <button
                      type="button"
                      role="radio"
                      aria-checked={draft.profileId === null}
                      onClick={() => pickProfile(null)}
                      className={`pressable flex flex-col items-start gap-1 rounded-md border p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                        draft.profileId === null
                          ? "border-accent bg-accent/5 ring-1 ring-accent/40"
                          : "border-border bg-surface"
                      }`}
                    >
                      <span className="font-medium text-foreground">Fresh measurements</span>
                      <span className="text-small text-muted-foreground">
                        Type them in for this order
                      </span>
                    </button>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-end justify-between gap-3">
                  <Field label="Who is this order for?" htmlFor="co-label" error={errors.label} className="min-w-52">
                    <Input
                      id="co-label"
                      value={draft.label}
                      onChange={(e) => patch({ label: e.target.value.slice(0, 40) })}
                      placeholder="Me, Husband, Daughter…"
                      autoComplete="off"
                    />
                  </Field>
                  <div role="radiogroup" aria-label="Unit" className="flex gap-1">
                    {(["cm", "in"] as const).map((u) => (
                      <button
                        key={u}
                        type="button"
                        role="radio"
                        aria-checked={draft.unit === u}
                        onClick={() => switchUnit(u)}
                        className={`pressable min-h-11 rounded-md border px-4 text-small font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                          draft.unit === u
                            ? "border-accent bg-accent/10 text-foreground ring-1 ring-accent/40"
                            : "border-border bg-surface text-muted-foreground"
                        }`}
                      >
                        {u}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {group.requiredFields.map((field) => {
                    const info = measurementInfo(field)
                    return info.kind === "length" ? (
                      <div key={field} className="flex flex-col gap-1.5">
                        <label htmlFor={`co-${field}`} className="text-small font-medium text-foreground">
                          {info.label} <span className="font-normal text-muted-foreground">({draft.unit})</span>
                        </label>
                        <div className="flex items-stretch">
                          <button
                            type="button"
                            onClick={() => stepField(field, -1)}
                            aria-label={`Decrease ${info.label}`}
                            className="pressable flex w-11 items-center justify-center rounded-l-md border border-r-0 border-border bg-surface text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            −
                          </button>
                          <input
                            id={`co-${field}`}
                            inputMode="decimal"
                            autoComplete="off"
                            value={draft.values[field] ?? ""}
                            onChange={(e) => setFieldValue(field, e.target.value)}
                            aria-describedby={errors[field] ? `co-${field}-error` : `co-${field}-hint`}
                            aria-invalid={Boolean(errors[field])}
                            className="tnum h-11 w-full min-w-0 border-border bg-surface text-center text-body text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          />
                          <button
                            type="button"
                            onClick={() => stepField(field, 1)}
                            aria-label={`Increase ${info.label}`}
                            className="pressable flex w-11 items-center justify-center rounded-r-md border border-l-0 border-border bg-surface text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            +
                          </button>
                        </div>
                        {errors[field] ? (
                          <p id={`co-${field}-error`} className="text-xs text-danger">
                            {errors[field]}
                          </p>
                        ) : (
                          <p id={`co-${field}-hint`} className="text-xs text-muted-foreground">
                            {info.hint}
                          </p>
                        )}
                      </div>
                    ) : (
                      <Field key={field} label={info.label} htmlFor={`co-${field}`} error={errors[field]} hint={info.hint}>
                        <Input
                          id={`co-${field}`}
                          value={draft.values[field] ?? ""}
                          onChange={(e) => setFieldValue(field, e.target.value.slice(0, 200))}
                          placeholder={info.hint}
                          autoComplete="off"
                        />
                      </Field>
                    )
                  })}
                </div>

                {!draft.profileId ? (
                  <label className="flex min-h-11 cursor-pointer items-center gap-3">
                    <Checkbox
                      checked={draft.saveAsProfile}
                      onCheckedChange={(checked) => patch({ saveAsProfile: checked === true })}
                      aria-label="Save these measurements as a profile"
                    />
                    <span className="text-small text-foreground">
                      Save these as a profile — next checkout is a 30-second step
                    </span>
                  </label>
                ) : null}

                <div className="hidden items-center justify-end gap-2 lg:flex">
                  <Button
                    size="lg"
                    onClick={() => {
                      if (validateMeasurements()) goStep(1)
                    }}
                  >
                    Continue <HugeiconsIcon icon={ArrowLeft02Icon} className="size-4 rotate-180" aria-hidden="true" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          </section>
        ) : null}

        {draft.step === 1 ? (
          <section className="form-step" data-dir={dir} aria-labelledby="checkout-step-heading">
            <h2 id="checkout-step-heading" tabIndex={-1} className="sr-only">
              Delivery
            </h2>
            <Card>
              <CardContent className="flex flex-col gap-5 p-4 sm:p-6">
                <div className="flex flex-col gap-1">
                  <h3 className="font-display text-h3">How should the work get to you?</h3>
                  <p className="text-small text-muted-foreground">
                    Options offered by {group.tailor.businessName} for everything
                    in this cart.
                  </p>
                </div>

                <div role="radiogroup" aria-label="Fulfilment method" className="flex flex-col gap-2">
                  {methodCards.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      role="radio"
                      aria-checked={draft.fulfilment === o.value}
                      onClick={() => patch({ fulfilment: o.value })}
                      className={`pressable flex items-start gap-3 rounded-md border p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                        draft.fulfilment === o.value
                          ? "border-accent bg-accent/5 ring-1 ring-accent/40"
                          : "border-border bg-surface"
                      }`}
                    >
                      <span className="flex size-5 items-center justify-center rounded-full border border-border bg-surface text-foreground">
                        {draft.fulfilment === o.value ? (
                          <HugeiconsIcon icon={Tick02Icon} className="size-3" aria-hidden="true" />
                        ) : null}
                      </span>
                      <span className="flex flex-col gap-0.5">
                        <span className="font-medium text-foreground">{o.label}</span>
                        <span className="text-small text-muted-foreground">{o.description}</span>
                        {o.value !== "TAILOR_DELIVERY" && group.tailor.address ? (
                          <span className="flex items-center gap-1.5 text-small text-muted-foreground">
                            <HugeiconsIcon icon={Location01Icon} className="size-3.5 shrink-0" aria-hidden="true" />
                            {group.tailor.address}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  ))}
                </div>
                {errors.fulfilment ? (
                  <p role="alert" className="text-small text-danger">
                    {errors.fulfilment}
                  </p>
                ) : null}

                {draft.fulfilment === "TAILOR_DELIVERY" ? (
                  <div className="flex flex-col gap-3 rounded-md border border-border bg-surface-2 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-small font-medium text-foreground">Delivery address</p>
                      <Button variant="secondary" onClick={() => setAddingAddress((v) => !v)}>
                        <HugeiconsIcon icon={Add01Icon} className="size-4" aria-hidden="true" />
                        {addingAddress ? "Close" : "Add new"}
                      </Button>
                    </div>

                    {addingAddress ? (
                      <AddressForm
                        showDefaultToggle={false}
                        submitLabel="Add address"
                        onSaved={(id) => {
                          setAddresses((prev) => [
                            ...prev,
                            {
                              id,
                              line1: "New address — refresh to edit",
                              city: "",
                              state: "",
                              phone: "",
                              isDefault: false,
                            },
                          ])
                          patch({ addressId: id })
                          setAddingAddress(false)
                          router.refresh()
                        }}
                      />
                    ) : null}

                    <div role="radiogroup" aria-label="Delivery address" className="flex flex-col gap-2">
                      {addresses.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          role="radio"
                          aria-checked={draft.addressId === a.id}
                          onClick={() => patch({ addressId: a.id })}
                          className={`pressable flex items-start gap-3 rounded-md border p-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                            draft.addressId === a.id
                              ? "border-accent bg-surface ring-1 ring-accent/40"
                              : "border-border bg-surface"
                          }`}
                        >
                          <span className="flex size-5 items-center justify-center rounded-full border border-border bg-surface text-foreground">
                            {draft.addressId === a.id ? (
                              <HugeiconsIcon icon={Tick02Icon} className="size-3" aria-hidden="true" />
                            ) : null}
                          </span>
                          <span className="flex flex-col">
                            <span className="text-small font-medium text-foreground">
                              {a.line1}, {a.city}, {a.state}
                            </span>
                            {a.phone ? (
                              <span className="tnum text-small text-muted-foreground">{a.phone}</span>
                            ) : null}
                          </span>
                        </button>
                      ))}
                    </div>
                    {errors.address ? (
                      <p role="alert" className="text-small text-danger">
                        {errors.address}
                      </p>
                    ) : null}

                    <p className="flex items-start gap-2 text-small text-muted-foreground">
                      <HugeiconsIcon icon={TruckIcon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                      Delivery fee is confirmed by the tailor when accepting —
                      nothing is charged until you pay into escrow.
                    </p>
                  </div>
                ) : null}

                <div className="hidden items-center justify-between gap-2 lg:flex">
                  <Button variant="ghost" onClick={() => goStep(0)}>
                    <HugeiconsIcon icon={ArrowLeft02Icon} className="size-4" aria-hidden="true" /> Back
                  </Button>
                  <Button
                    size="lg"
                    onClick={() => {
                      if (validateFulfilment()) goStep(2)
                    }}
                  >
                    Continue <HugeiconsIcon icon={ArrowLeft02Icon} className="size-4 rotate-180" aria-hidden="true" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          </section>
        ) : null}

        {draft.step === 2 ? (
          <section className="form-step" data-dir={dir} aria-labelledby="checkout-step-heading">
            <h2 id="checkout-step-heading" tabIndex={-1} className="sr-only">
              Review
            </h2>
            <Card>
              <CardContent className="flex flex-col gap-5 p-4 sm:p-6">
                <div className="flex flex-col gap-1">
                  <h3 className="font-display text-h3">Review your order</h3>
                  <p className="text-small text-muted-foreground">
                    One last look before it goes to {group.tailor.businessName}.
                  </p>
                </div>

                <ul className="flex flex-col divide-y divide-border">
                  {group.items.map((item) => (
                    <li key={item.itemId} className="flex flex-col gap-1 py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="font-medium text-foreground">
                          {item.title} <span className="text-muted-foreground">× {item.qty}</span>
                        </p>
                        <p className="tnum text-body font-semibold text-foreground">
                          {formatMoney(item.lineTotalMinor)}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.packageName ? <Badge variant="secondary">{item.packageName}</Badge> : null}
                        {item.addons.map((a) => (
                          <Badge key={a.id} variant="outline">
                            {a.name}
                          </Badge>
                        ))}
                        <Badge variant="outline">
                          {item.fabricSource === "CUSTOMER" ? "My fabric" : "Tailor's fabric"}
                        </Badge>
                      </div>
                      {item.notes ? (
                        <p className="text-small text-muted-foreground">“{item.notes}”</p>
                      ) : null}
                    </li>
                  ))}
                </ul>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1 rounded-md border border-border bg-surface p-4">
                    <p className="text-small font-medium text-foreground">
                      Measurements — {draft.label}
                    </p>
                    <dl className="flex flex-col gap-1">
                      {group.requiredFields.map((field) => {
                        const info = measurementInfo(field)
                        const raw = draft.values[field] ?? ""
                        return (
                          <div key={field} className="flex items-baseline justify-between gap-3">
                            <dt className="text-small text-muted-foreground">{info.label}</dt>
                            <dd className="tnum text-small font-medium text-foreground">
                              {info.kind === "length" ? `${raw} ${draft.unit}` : raw}
                            </dd>
                          </div>
                        )
                      })}
                    </dl>
                  </div>

                  <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-4">
                    <p className="text-small font-medium text-foreground">Delivery</p>
                    <p className="text-small text-muted-foreground">
                      {FULFILMENT_OPTIONS.find((o) => o.value === draft.fulfilment)?.label}
                      {draft.fulfilment !== "TAILOR_DELIVERY" && group.tailor.address
                        ? ` · ${group.tailor.address}`
                        : ""}
                    </p>
                    {draft.fulfilment === "TAILOR_DELIVERY" && selectedAddress ? (
                      <p className="text-small text-muted-foreground">
                        {selectedAddress.line1}, {selectedAddress.city}, {selectedAddress.state}
                      </p>
                    ) : null}
                    {draft.fulfilment === "TAILOR_DELIVERY" ? (
                      <p className="text-small text-muted-foreground">
                        Fee confirmed by the tailor at acceptance.
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-col gap-1 rounded-md border border-border bg-surface-2 p-4">
                  <p className="flex items-baseline justify-between gap-3 text-small">
                    <span className="text-muted-foreground">Subtotal</span>
                    <span className="tnum font-medium text-foreground">{formatMoney(group.subtotalMinor)}</span>
                  </p>
                  <p className="flex items-baseline justify-between gap-3 text-small">
                    <span className="text-muted-foreground">Delivery</span>
                    <span className="tnum font-medium text-foreground">
                      {draft.fulfilment === "TAILOR_DELIVERY" ? "Confirmed at acceptance" : "—"}
                    </span>
                  </p>
                  {draft.coupon ? (
                    <p className="flex items-baseline justify-between gap-3 text-small">
                      <span className="flex items-center gap-1">
                        <HugeiconsIcon icon={Tag01Icon} className="size-3.5 text-success" aria-hidden="true" />
                        <span className="font-medium text-foreground">{draft.coupon.code}</span>
                        <span className="text-muted-foreground">({draft.coupon.description})</span>
                        <button
                          type="button"
                          onClick={removeCoupon}
                          className="ml-1 rounded-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          Remove
                        </button>
                      </span>
                      <span className="tnum font-medium text-success">
                        −{formatMoney(draft.coupon.discountMinor)}
                      </span>
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <Input
                          value={couponInput}
                          onChange={(e) => {
                            setCouponInput(e.target.value.toUpperCase())
                            setCouponError(null)
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault()
                              void applyCoupon()
                            }
                          }}
                          placeholder="Promo code"
                          aria-label="Promo code"
                          autoCapitalize="characters"
                          autoCorrect="off"
                          spellCheck={false}
                          className="h-8 max-w-[180px] font-mono text-small uppercase"
                          disabled={couponChecking}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void applyCoupon()}
                          disabled={couponChecking || couponInput.trim().length < 3}
                        >
                          {couponChecking ? "Checking…" : "Apply"}
                        </Button>
                      </div>
                      {couponError ? (
                        <p className="text-small text-destructive" role="alert">
                          {couponError}
                        </p>
                      ) : (
                        <p className="text-small text-muted-foreground">
                          Platform-funded — the tailor still earns full value.
                        </p>
                      )}
                    </div>
                  )}
                  <p className="flex items-baseline justify-between gap-3 border-t border-border pt-2">
                    <span className="font-medium text-foreground">Total due to escrow</span>
                    <span className="tnum font-display text-h3 font-semibold text-foreground">
                      {formatMoney(group.subtotalMinor - (draft.coupon?.discountMinor ?? 0))}
                    </span>
                  </p>
                </div>

                <p className="flex items-start gap-2 rounded-md border border-success/40 bg-success/10 p-3 text-small text-foreground">
                  <HugeiconsIcon icon={ShieldCheckIcon} className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
                  You pay into escrow once {group.tailor.businessName} accepts.
                  The money is released only after you confirm the finished
                  work.
                </p>

                <div className="hidden items-center justify-between gap-2 lg:flex">
                  <Button variant="ghost" onClick={() => goStep(1)} disabled={submitting}>
                    <HugeiconsIcon icon={ArrowLeft02Icon} className="size-4" aria-hidden="true" /> Back
                  </Button>
                  <Button size="lg" onClick={() => void placeOrder()} disabled={submitting}>
                    <HugeiconsIcon icon={ShieldCheckIcon} className="size-4" aria-hidden="true" />
                    {submitting ? "Placing order…" : "Place order"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          </section>
        ) : null}
      </div>

      {/* Trust strip */}
      <p className="hidden items-center gap-2 text-small text-muted-foreground lg:flex">
        <HugeiconsIcon icon={BadgeCheckIcon} className="size-4 shrink-0 text-success" aria-hidden="true" />
        Escrow-protected checkout · measurements frozen into the order ·
        cancel free before the tailor accepts.
      </p>
    </div>
  )
}

/** Prefill display values from a profile (canonical cm → display unit). */
function prefill(
  profile: CheckoutProfile | null,
  unit: MeasurementUnit,
): Record<string, string> {
  if (!profile) return {}
  const out: Record<string, string> = {}
  const target = profile.unit ?? unit
  for (const [key, cm] of Object.entries(profile.data)) {
    out[key] = cmToDisplay(cm, target)
  }
  return out
}
