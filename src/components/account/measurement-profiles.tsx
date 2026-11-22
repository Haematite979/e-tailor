"use client"

/**
 * Measurement profiles manager (Step 8, spec 3.4): saved profiles per
 * customer ("Me", "Husband", "Daughter"), cm/in toggle with lossless
 * conversion (canonical cm storage — src/lib/measurements.ts),
 * illustrated how-to-measure hints, versioned edits. Deleting a profile
 * uses hold-to-confirm (Section 8); past orders keep their frozen
 * snapshots regardless.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import {
  deleteMeasurementProfileAction,
  saveMeasurementProfileAction,
} from "@/app/actions/measurements"
import { HoldConfirmButton } from "@/components/hold-confirm-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { MEASUREMENT_FIELDS, measurementInfo } from "@/lib/catalog"
import {
  cmToDisplay,
  displayToCm,
  profileFieldKeys,
  type MeasurementUnit,
} from "@/lib/measurements"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon, InformationCircleIcon, PencilEdit01Icon, RulerIcon } from "@hugeicons/core-free-icons"

/** Display order: head down, then torso, then lower body. */
const PROFILE_FIELDS = [
  "height",
  "neck",
  "shoulder",
  "chest",
  "bust",
  "sleeve",
  "waist",
  "hip",
  "hips",
  "thigh",
  "inseam",
  "bodiceLength",
  "skirtLength",
  "length",
] as const

export type MeasurementProfileView = {
  id: string
  label: string
  unit: MeasurementUnit
  data: Record<string, number>
  version: number
  updatedAt: string
}

export function MeasurementProfiles({
  profiles,
}: {
  profiles: MeasurementProfileView[]
}) {
  const router = useRouter()
  const [editing, setEditing] = React.useState<
    { id: string | null; label: string; unit: MeasurementUnit; data: Record<string, number> } | null
  >(null)

  function startCreate() {
    setEditing({ id: null, label: "", unit: "cm", data: {} })
  }

  function startEdit(p: MeasurementProfileView) {
    setEditing({ id: p.id, label: p.label, unit: p.unit, data: { ...p.data } })
  }

  async function remove(id: string) {
    const res = await deleteMeasurementProfileAction(id)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Profile deleted")
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-small text-muted-foreground">
          {profiles.length === 0
            ? "No profiles yet — save one and checkout becomes a 30-second step."
            : `${profiles.length} profile${profiles.length === 1 ? "" : "s"} · snapshots are frozen into each order, so edits never change past orders.`}
        </p>
        <Button onClick={startCreate}>
          <HugeiconsIcon icon={Add01Icon} className="size-4" aria-hidden="true" /> Add profile
        </Button>
      </div>

      {editing ? (
        <MeasurementForm
          key={editing.id ?? "new"}
          initial={editing}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            router.refresh()
          }}
        />
      ) : null}

      <ul className="flex flex-col gap-3">
        {profiles.map((p) => (
          <li key={p.id}>
            <Card>
              <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-display text-h3">{p.label}</p>
                    <Badge variant="secondary">{p.unit}</Badge>
                    <Badge variant="outline">v{p.version}</Badge>
                    <span className="text-small text-muted-foreground">
                      {Object.keys(p.data).length} measurement
                      {Object.keys(p.data).length === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" onClick={() => startEdit(p)}>
                      <HugeiconsIcon icon={PencilEdit01Icon} className="size-4" aria-hidden="true" /> Edit
                    </Button>
                    <HoldConfirmButton
                      label="Delete"
                      onConfirm={() => void remove(p.id)}
                      className="pressable flex h-11 items-center justify-center rounded-md border border-border bg-surface px-4 text-small font-medium text-muted-foreground hover:bg-danger/10 hover:text-danger"
                    />
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3 lg:grid-cols-4">
                  {Object.entries(p.data)
                    .sort(
                      ([a], [b]) =>
                        PROFILE_FIELDS.indexOf(a as (typeof PROFILE_FIELDS)[number]) -
                        PROFILE_FIELDS.indexOf(b as (typeof PROFILE_FIELDS)[number]),
                    )
                    .map(([key, cm]) => (
                      <div key={key} className="flex items-baseline justify-between gap-2 border-b border-border/60 py-1">
                        <dt className="text-small text-muted-foreground">{measurementInfo(key).label}</dt>
                        <dd className="tnum text-small font-medium text-foreground">
                          {measurementInfo(key).kind === "length"
                            ? `${cmToDisplay(cm, p.unit)} ${p.unit}`
                            : String(cm)}
                        </dd>
                      </div>
                    ))}
                </dl>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------

function MeasurementForm({
  initial,
  onCancel,
  onSaved,
}: {
  initial: { id: string | null; label: string; unit: MeasurementUnit; data: Record<string, number> }
  onCancel: () => void
  onSaved: () => void
}) {
  const [label, setLabel] = React.useState(initial.label)
  const [unit, setUnit] = React.useState<MeasurementUnit>(initial.unit)
  // Display strings keyed by field, in the CURRENT unit.
  const [values, setValues] = React.useState<Record<string, string>>(() => {
    const out: Record<string, string> = {}
    for (const [key, cm] of Object.entries(initial.data)) {
      out[key] = cmToDisplay(cm, initial.unit)
    }
    return out
  })
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [saving, setSaving] = React.useState(false)

  function setField(key: string, raw: string) {
    setValues((prev) => ({ ...prev, [key]: raw.slice(0, 8) }))
    setErrors((prev) => {
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  /** Unit toggle converts every non-empty value through canonical cm. */
  function switchUnit(next: MeasurementUnit) {
    if (next === unit) return
    setValues((prev) => {
      const out: Record<string, string> = {}
      for (const [key, display] of Object.entries(prev)) {
        const cm = displayToCm(display, unit)
        out[key] = cm === null ? "" : cmToDisplay(cm, next)
      }
      return out
    })
    setUnit(next)
  }

  function step(key: string, direction: 1 | -1) {
    const stepSize = unit === "cm" ? 1 : 0.25
    const current = Number.parseFloat(values[key]?.replace(",", ".") ?? "")
    const base = Number.isFinite(current) ? current : 0
    const next = Math.max(0, Math.round((base + direction * stepSize) * 100) / 100)
    setField(key, String(next))
  }

  function validate(): boolean {
    const next: Record<string, string> = {}
    if (label.trim().length === 0) next.label = "Give the profile a name."
    let filled = 0
    for (const key of PROFILE_FIELDS) {
      const raw = values[key]?.trim()
      if (!raw) continue
      filled += 1
      if (displayToCm(raw, unit) === null) {
        next[key] =
          unit === "cm" ? "Between 20 and 300 cm." : "Between 8 and 118 inches."
      }
    }
    if (filled === 0) next.form = "Fill in at least one measurement."
    setErrors(next)
    return Object.keys(next).length === 0
  }

  async function save() {
    if (!validate()) return
    setSaving(true)
    const data: Record<string, number> = {}
    for (const key of PROFILE_FIELDS) {
      const cm = displayToCm(values[key]?.trim() ?? "", unit)
      if (cm !== null) data[key] = cm
    }
    try {
      const res = await saveMeasurementProfileAction({
        id: initial.id,
        label: label.trim(),
        unit,
        data,
      })
      if (!res.ok) {
        setErrors({ [res.field ?? "form"]: res.error })
        toast.error(res.error)
        return
      }
      toast.success(initial.id ? "Profile updated" : "Profile saved")
      onSaved()
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="border-accent/40">
      <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Profile name" htmlFor="mp-label" error={errors.label} className="min-w-52">
              <Input
                id="mp-label"
                value={label}
                onChange={(e) => {
                  setLabel(e.target.value.slice(0, 40))
                  setErrors((p) => ({ ...p, label: "" }))
                }}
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
                  aria-checked={unit === u}
                  onClick={() => switchUnit(u)}
                  className={`pressable min-h-11 rounded-md border px-4 text-small font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    unit === u
                      ? "border-accent bg-accent/10 text-foreground ring-1 ring-accent/40"
                      : "border-border bg-surface text-muted-foreground"
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>
          <HowToMeasureGuide />
        </div>

        {errors.form ? (
          <p role="alert" className="text-small text-danger">
            {errors.form}
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {PROFILE_FIELDS.map((key) => {
            const info = MEASUREMENT_FIELDS[key]
            return (
              <div key={key} className="flex flex-col gap-1.5">
                <label
                  htmlFor={`mp-${key}`}
                  className="flex items-baseline justify-between gap-2 text-small font-medium text-foreground"
                >
                  <span>{measurementInfo(key).label}</span>
                  <span className="text-xs font-normal text-muted-foreground">{key}</span>
                </label>
                <div className="flex items-stretch">
                  <button
                    type="button"
                    onClick={() => step(key, -1)}
                    aria-label={`Decrease ${measurementInfo(key).label}`}
                    className="pressable flex w-11 items-center justify-center rounded-l-md border border-r-0 border-border bg-surface text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    −
                  </button>
                  <input
                    id={`mp-${key}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={values[key] ?? ""}
                    onChange={(e) => setField(key, e.target.value)}
                    aria-describedby={errors[key] ? `mp-${key}-error` : `mp-${key}-hint`}
                    aria-invalid={Boolean(errors[key])}
                    className="tnum h-11 w-full min-w-0 border-border bg-surface text-center text-body text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  />
                  <button
                    type="button"
                    onClick={() => step(key, 1)}
                    aria-label={`Increase ${measurementInfo(key).label}`}
                    className="pressable flex w-11 items-center justify-center rounded-r-md border border-l-0 border-border bg-surface text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    +
                  </button>
                </div>
                {errors[key] ? (
                  <p id={`mp-${key}-error`} className="text-xs text-danger">
                    {errors[key]}
                  </p>
                ) : (
                  <p id={`mp-${key}-hint`} className="text-xs text-muted-foreground">
                    {info?.hint}
                  </p>
                )}
              </div>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? "Saving…" : initial.id ? "Save changes" : "Save profile"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// How-to-measure guide (spec 3.4: illustrated hints)
// ---------------------------------------------------------------------------

function HowToMeasureGuide() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost">
          <HugeiconsIcon icon={RulerIcon} className="size-4" aria-hidden="true" /> How to measure
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>How to measure</DialogTitle>
          <DialogDescription>
            Use a soft tape measure and stand relaxed. Measure over light
            clothing, not thick layers. Two people are easier than one —
            ask a friend for the back measurements.
          </DialogDescription>
        </DialogHeader>
        <MeasureFigure />
        <ul className="flex flex-col gap-2.5 text-small text-foreground">
          {profileFieldKeys(MEASUREMENT_FIELDS)
            .filter((k) => (PROFILE_FIELDS as readonly string[]).includes(k))
            .sort(
              (a, b) =>
                PROFILE_FIELDS.indexOf(a as (typeof PROFILE_FIELDS)[number]) -
                PROFILE_FIELDS.indexOf(b as (typeof PROFILE_FIELDS)[number]),
            )
            .map((key) => (
              <li key={key} className="flex gap-2.5">
                <HugeiconsIcon icon={InformationCircleIcon} className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span>
                  <strong className="font-medium">{measurementInfo(key).label}:</strong>{" "}
                  {measurementInfo(key).hint}
                </span>
              </li>
            ))}
        </ul>
        <p className="text-small text-muted-foreground">
          Values in your profile are stored in centimetres and shown in
          your preferred unit — toggling cm/in converts losslessly.
        </p>
      </DialogContent>
    </Dialog>
  )
}

/** Simple line-art figure with the four core horizontal measure points. */
function MeasureFigure() {
  return (
    <svg
      viewBox="0 0 240 200"
      role="img"
      aria-label="Figure showing where bust, waist and hip measurements are taken"
      className="mx-auto h-44 w-full max-w-56 text-muted-foreground"
    >
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        {/* head */}
        <circle cx="120" cy="26" r="13" />
        {/* body outline */}
        <path d="M120 39 C 96 44 92 60 90 78 L84 130 C 82 150 92 168 100 176" />
        <path d="M120 39 C 144 44 148 60 150 78 L156 130 C 158 150 148 168 140 176" />
        {/* arms */}
        <path d="M92 56 L70 108" />
        <path d="M148 56 L170 108" />
      </g>
      {/* bust line */}
      <g stroke="var(--accent)" strokeWidth="2">
        <path d="M74 74 L166 74" strokeDasharray="5 4" />
      </g>
      <text x="170" y="78" fontSize="11" fill="var(--accent)">bust</text>
      {/* waist line */}
      <g stroke="var(--accent)" strokeWidth="2">
        <path d="M82 104 L158 104" strokeDasharray="5 4" />
      </g>
      <text x="162" y="108" fontSize="11" fill="var(--accent)">waist</text>
      {/* hip line */}
      <g stroke="var(--accent)" strokeWidth="2">
        <path d="M78 132 L162 132" strokeDasharray="5 4" />
      </g>
      <text x="166" y="136" fontSize="11" fill="var(--accent)">hip</text>
      {/* inseam */}
      <g stroke="var(--accent)" strokeWidth="2">
        <path d="M120 136 L120 186" strokeDasharray="5 4" />
      </g>
      <text x="126" y="182" fontSize="11" fill="var(--accent)">inseam</text>
    </svg>
  )
}
