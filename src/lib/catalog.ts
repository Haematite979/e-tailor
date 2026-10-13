/**
 * Catalogue metadata (Step 6): measurement-field display info and
 * fulfilment-method options.
 *
 * Spec 3.2: "Platform category schema defines which measurement fields a
 * listing requires (e.g., trousers need waist, hip, inseam, thigh)." The
 * field keys come from Category.measurementFields; this map turns them into
 * human labels + hints. Unknown keys (a future category) still render with
 * a prettified label, so the platform never shows raw slugs to customers.
 */

export type MeasurementFieldInfo = {
  label: string
  /** One-line "how to measure" hint shown at checkout (spec 3.4). */
  hint: string
  /** Length fields are numeric (cm/in); text fields are free-form. */
  kind: "length" | "text"
}

export const MEASUREMENT_FIELDS: Record<string, MeasurementFieldInfo> = {
  chest: { label: "Chest", hint: "Around the fullest part of the chest, under the arms.", kind: "length" },
  bust: { label: "Bust", hint: "Around the fullest part of the bust, keeping the tape level.", kind: "length" },
  waist: { label: "Waist", hint: "Around the natural waistline — where the body bends sideways.", kind: "length" },
  hip: { label: "Hip", hint: "Around the fullest part of the hips.", kind: "length" },
  hips: { label: "Hips", hint: "Around the fullest part of the hips.", kind: "length" },
  thigh: { label: "Thigh", hint: "Around the widest part of one thigh.", kind: "length" },
  shoulder: { label: "Shoulder", hint: "Across the back, from one shoulder bone to the other.", kind: "length" },
  sleeve: { label: "Sleeve length", hint: "Shoulder point to wrist, arm slightly bent.", kind: "length" },
  inseam: { label: "Inseam", hint: "Crotch to the ankle bone along the inner leg.", kind: "length" },
  neck: { label: "Neck", hint: "Around the base of the neck, one finger loose.", kind: "length" },
  length: { label: "Garment length", hint: "From the shoulder neck point down to the desired hem.", kind: "length" },
  bodiceLength: { label: "Bodice length", hint: "Shoulder neck point to the natural waist.", kind: "length" },
  skirtLength: { label: "Skirt length", hint: "Natural waist down to the desired hem.", kind: "length" },
  height: { label: "Height", hint: "Standing straight, floor to crown.", kind: "length" },
  // Kids category: age is order-scoped info, NOT a body length — text kind
  // keeps it out of the 20–300 cm length validation and unit conversion.
  age: { label: "Age", hint: "How old is the child, in years?", kind: "text" },
  garmentType: { label: "Garment type", hint: "What are we working on? e.g. trousers, agbada.", kind: "text" },
  currentFit: { label: "Current fit", hint: "How does it fit today? e.g. loose at the waist.", kind: "text" },
  desiredFit: { label: "Desired fit", hint: "How should it fit after the work?", kind: "text" },
  damageDescription: { label: "Damage details", hint: "Describe the repair needed and where.", kind: "text" },
}

/** Label for a field key, prettified when not in the map. */
export function measurementLabel(key: string): string {
  return MEASUREMENT_FIELDS[key]?.label ?? key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()
}

export function measurementInfo(key: string): MeasurementFieldInfo {
  return MEASUREMENT_FIELDS[key] ?? { label: measurementLabel(key), hint: "", kind: "length" }
}

// ---------------------------------------------------------------------------
// Fulfilment (spec 3.10 — courier integration is phase 2)
// ---------------------------------------------------------------------------

export type FulfilmentOption = {
  value: "DROPOFF" | "PICKUP" | "TAILOR_DELIVERY" | "COURIER"
  label: string
  description: string
  /** Phase-2 methods are shown but not selectable. */
  available: boolean
}

export const FULFILMENT_OPTIONS: readonly FulfilmentOption[] = [
  {
    value: "DROPOFF",
    label: "Customer drops off",
    description: "Bring the fabric or garment to the workshop.",
    available: true,
  },
  {
    value: "PICKUP",
    label: "Pick up from tailor",
    description: "Collect the finished work from the workshop.",
    available: true,
  },
  {
    value: "TAILOR_DELIVERY",
    label: "Tailor delivers",
    description: "The tailor brings the finished work to you.",
    available: true,
  },
  {
    value: "COURIER",
    label: "Courier",
    description: "Tracked courier delivery — coming in phase 2.",
    available: false,
  },
]

export function fulfilmentLabel(value: string): string {
  return FULFILMENT_OPTIONS.find((o) => o.value === value)?.label ?? value
}
