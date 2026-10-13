/**
 * Measurement unit helpers (Step 8, spec 3.4 + Section 9).
 *
 * Canonical storage is ALWAYS centimetres (1 decimal at most) in
 * MeasurementProfile.data and in the order's measurementSnapshot. The
 * profile's `unit` field records the customer's preferred display
 * unit. Conversions happen only for display: cm → in divides by 2.54
 * and rounds to 2 decimals; in → cm multiplies and rounds to 1
 * decimal. Because the canonical cm value is never overwritten by a
 * converted display value, repeated toggling cannot accumulate error
 * (the "lossless" requirement in Section 9).
 *
 * Text-kind fields (garmentType, damageDescription…) are order-scoped
 * free-form answers, never profile fields.
 */
export type MeasurementUnit = "cm" | "in"

const CM_PER_IN = 2.54

/** Plausible body-measurement range in cm (spec 3.4 fit-assist guard). */
export const MIN_LENGTH_CM = 20
export const MAX_LENGTH_CM = 300

export function cmToDisplay(cm: number, unit: MeasurementUnit): string {
  if (!Number.isFinite(cm)) return ""
  if (unit === "cm") {
    return trimDecimal(cm, 1)
  }
  return trimDecimal(cm / CM_PER_IN, 2)
}

/** Parse a display string back to canonical cm; null when invalid. */
export function displayToCm(value: string, unit: MeasurementUnit): number | null {
  const parsed = Number.parseFloat(value.replace(",", "."))
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  const cm = unit === "cm" ? parsed : parsed * CM_PER_IN
  const rounded = Math.round(cm * 10) / 10
  if (rounded < MIN_LENGTH_CM || rounded > MAX_LENGTH_CM) return null
  return rounded
}

/** Round for canonical storage (cm, 1 decimal). */
export function toCanonicalCm(value: number): number {
  return Math.round(value * 10) / 10
}

function trimDecimal(n: number, decimals: number): string {
  const fixed = n.toFixed(decimals)
  return fixed.replace(/\.?0+$/, "")
}

/** Length-kind measurement fields that belong on a saved profile. */
export function profileFieldKeys(known: Record<string, { kind: string }>): string[] {
  return Object.entries(known)
    .filter(([, info]) => info.kind === "length")
    .map(([key]) => key)
}
