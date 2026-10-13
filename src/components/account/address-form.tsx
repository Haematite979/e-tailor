"use client"

/**
 * Address form (Step 8, spec 3.10: "Address book with map pin").
 * Shared by /account/addresses and the checkout fulfilment step. The
 * map pin is optional (D-024 keyless picker); phone is optional contact
 * info for the delivery.
 */
import * as React from "react"
import { toast } from "sonner"

import { saveAddressAction } from "@/app/actions/addresses"
import { MapPicker, type Pin } from "@/components/onboarding/map-picker"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

export type AddressDraft = {
  id: string | null
  line1: string
  city: string
  state: string
  phone: string
  lat: number | null
  lng: number | null
  isDefault: boolean
}

export function AddressForm({
  initial,
  onSaved,
  onCancel,
  submitLabel = "Save address",
  showDefaultToggle = true,
}: {
  initial?: AddressDraft
  onSaved: (id: string) => void
  onCancel?: () => void
  submitLabel?: string
  showDefaultToggle?: boolean
}) {
  const [draft, setDraft] = React.useState<AddressDraft>(
    initial ?? { id: null, line1: "", city: "", state: "", phone: "", lat: null, lng: null, isDefault: false },
  )
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [saving, setSaving] = React.useState(false)

  function set<K extends keyof AddressDraft>(key: K, value: AddressDraft[K]) {
    setDraft((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => {
      if (!prev[key as string]) return prev
      const next = { ...prev }
      delete next[key as string]
      return next
    })
  }

  function validate(): boolean {
    const next: Record<string, string> = {}
    if (draft.line1.trim().length < 5) next.line1 = "Give the street address — at least 5 characters."
    if (draft.city.trim().length < 2) next.city = "City is required."
    if (draft.state.trim().length < 2) next.state = "State is required."
    if (draft.phone.trim() && !/^[+0-9][0-9\s-]{6,19}$/.test(draft.phone.trim())) {
      next.phone = "That phone number doesn't look right."
    }
    setErrors(next)
    return Object.keys(next).length === 0
  }

  async function save() {
    if (!validate()) return
    setSaving(true)
    try {
      const res = await saveAddressAction({
        id: draft.id,
        line1: draft.line1.trim(),
        city: draft.city.trim(),
        state: draft.state.trim(),
        phone: draft.phone.trim(),
        lat: draft.lat,
        lng: draft.lng,
        isDefault: draft.isDefault,
      })
      if (!res.ok) {
        setErrors({ [res.field ?? "line1"]: res.error })
        toast.error(res.error)
        return
      }
      toast.success(draft.id ? "Address updated" : "Address saved")
      onSaved(res.id)
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <Field label="Street address" htmlFor="addr-line1" error={errors.line1}>
        <Input
          id="addr-line1"
          value={draft.line1}
          onChange={(e) => set("line1", e.target.value.slice(0, 160))}
          placeholder="Flat 4, 17 Alagbon Street"
          autoComplete="street-address"
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="City / area" htmlFor="addr-city" error={errors.city}>
          <Input
            id="addr-city"
            value={draft.city}
            onChange={(e) => set("city", e.target.value.slice(0, 60))}
            placeholder="Yaba"
            autoComplete="address-level2"
          />
        </Field>
        <Field label="State" htmlFor="addr-state" error={errors.state}>
          <Input
            id="addr-state"
            value={draft.state}
            onChange={(e) => set("state", e.target.value.slice(0, 60))}
            placeholder="Lagos"
            autoComplete="address-level1"
          />
        </Field>
      </div>

      <Field label="Contact phone" htmlFor="addr-phone" error={errors.phone} hint="Optional — for the tailor on delivery day.">
        <Input
          id="addr-phone"
          type="tel"
          inputMode="tel"
          value={draft.phone}
          onChange={(e) => set("phone", e.target.value.slice(0, 20))}
          placeholder="0801 234 5678"
          autoComplete="tel"
        />
      </Field>

      <div className="flex flex-col gap-2">
        <p className="text-small font-medium text-foreground">
          Map pin <span className="font-normal text-muted-foreground">(optional — helps the tailor find you)</span>
        </p>
        <MapPicker
          value={draft.lat !== null && draft.lng !== null ? { lat: draft.lat, lng: draft.lng } : null}
          onChange={(pin: Pin) => setDraft((prev) => ({ ...prev, lat: pin.lat, lng: pin.lng }))}
        />
      </div>

      {showDefaultToggle ? (
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <Checkbox
            checked={draft.isDefault}
            onCheckedChange={(checked) => set("isDefault", checked === true)}
            aria-label="Set as default address"
          />
          <span className="text-small text-foreground">Use as my default address</span>
        </label>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : submitLabel}
        </Button>
      </div>
    </form>
  )
}
