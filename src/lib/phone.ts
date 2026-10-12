/**
 * Pure phone helpers (no node: imports) — shared by server OTP code and the
 * client sign-in form so both agree on format.
 */

/**
 * Normalize a Nigerian mobile number to E.164 (`+234…`).
 * Accepts `+234…`, `234…`, `0…` and bare 10-digit local forms.
 * Returns null when the input cannot be a valid NG mobile number.
 */
export function normalizeNgPhone(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, "")
  if (!/^\+?\d+$/.test(digits)) return null

  let national: string
  if (digits.startsWith("+234")) national = digits.slice(4)
  else if (digits.startsWith("234") && digits.length >= 12) national = digits.slice(3)
  else if (digits.startsWith("0")) national = digits.slice(1)
  else national = digits

  // NG mobiles are 10 digits starting with 70–71, 80–81 or 90–91.
  if (!/^[789][01]\d{8}$/.test(national)) return null
  return `+234${national}`
}

/** +2348012345678 -> 0801 234 5678 (the local reading pattern). */
export function formatPhoneForDisplay(phone: string): string {
  if (phone.startsWith("+234") && phone.length === 14) {
    const local = `0${phone.slice(4)}`
    return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`
  }
  return phone
}
