/**
 * KYC domain helpers (Step 5).
 *
 * KycSubmission.status is a plain String per the spec sketch, with the
 * documented union in code: DRAFT (saved mid-wizard, not yet submitted)
 * | PENDING | APPROVED | REJECTED. Admin queues only surface PENDING.
 *
 * Rejections carry a reason code + free-text note, stored as
 * `"<CODE> — <note>"` in the single `reason` column (no schema change).
 */
export type KycStatus = "DRAFT" | "PENDING" | "APPROVED" | "REJECTED"

/** Reason codes shown to admins (spec 3.12) and surfaced to the tailor. */
export const KYC_REJECT_REASONS = [
  { code: "BLURRY", label: "Document or selfie is unclear" },
  { code: "EXPIRED", label: "ID document has expired" },
  { code: "NAME_MISMATCH", label: "Name doesn't match the account/profile" },
  { code: "SUSPECTED_FRAUD", label: "Suspected fraudulent document" },
  { code: "INCOMPLETE", label: "Document edges or details are cut off" },
  { code: "OTHER", label: "Other (explain in the note)" },
] as const

export type KycRejectCode = (typeof KYC_REJECT_REASONS)[number]["code"]

export function formatRejection(code: KycRejectCode, note: string): string {
  const trimmed = note.trim()
  return trimmed ? `${code} — ${trimmed}` : code
}

/** Parse a stored reason into (code, human text) for display. */
export function parseRejection(reason: string | null | undefined): {
  code: string
  note: string
} {
  if (!reason) return { code: "", note: "" }
  const [code, ...rest] = reason.split(" — ")
  const note = rest.join(" — ").trim()
  const label = KYC_REJECT_REASONS.find((r) => r.code === code)?.label
  return { code, note: label ? (note ? `${label}. ${note}` : label) : reason }
}

/** Parse a stored workingHours Json value for display. */
export type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun"

export type WorkingHours = Partial<Record<DayKey, { open: string; close: string } | null>>

export const DAY_LABELS: { key: DayKey; label: string }[] = [
  { key: "mon", label: "Monday" },
  { key: "tue", label: "Tuesday" },
  { key: "wed", label: "Wednesday" },
  { key: "thu", label: "Thursday" },
  { key: "fri", label: "Friday" },
  { key: "sat", label: "Saturday" },
  { key: "sun", label: "Sunday" },
]

export function formatWorkingHours(wh: unknown): string {
  if (!wh || typeof wh !== "object") return "Hours not set"
  const entries = DAY_LABELS.map(({ key, label }) => {
    const slot = (wh as WorkingHours)[key]
    if (!slot) return null
    return `${label.slice(0, 3)} ${slot.open}–${slot.close}`
  }).filter(Boolean)
  return entries.length ? entries.join(" · ") : "Hours not set"
}
