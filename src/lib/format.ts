/**
 * Money helpers.
 *
 * All amounts are stored and computed as integer minor units (kobo for NGN).
 * Floats are never used for money. These helpers convert minor units to a
 * display string using integer arithmetic only (division + remainder),
 * so no floating-point rounding can ever leak into a price.
 */

export const DEFAULT_CURRENCY = "NGN" as const;

const CURRENCY_SYMBOLS: Record<string, string> = {
  NGN: "₦",
  USD: "$",
  EUR: "€",
  GBP: "£",
  GHS: "₵",
  KES: "KSh",
};

export function currencySymbol(currency: string = DEFAULT_CURRENCY): string {
  return CURRENCY_SYMBOLS[currency] ?? currency;
}

function groupDigits(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * Format integer minor units as a display string, e.g. 2_500_000 → "₦25,000".
 * Optional `signed` prefixes "+" / "−" for ledger-style deltas.
 */
export function formatMoney(
  minor: number,
  currency: string = DEFAULT_CURRENCY,
  opts: { signed?: boolean; showMinor?: boolean } = {},
): string {
  const negative = minor < 0;
  const abs = Math.abs(Math.trunc(minor));
  const major = Math.trunc(abs / 100);
  const frac = abs % 100;

  const majorStr = groupDigits(String(major));
  const minorStr = frac === 0 || !opts.showMinor ? "" : `.${String(frac).padStart(2, "0")}`;

  const sign = opts.signed ? (negative ? "−" : "+") : negative ? "−" : "";
  return `${sign}${currencySymbol(currency)}${majorStr}${minorStr}`;
}

/**
 * Parse a user-entered money string ("₦12,500", "12500.50") into integer
 * minor units. Returns null when the input is not a valid amount.
 */
export function parseMoneyToMinor(input: string): number | null {
  const cleaned = input.replace(/[^\d.]/g, "");
  if (!cleaned) return null;
  const [majorPart, fracPart, ...rest] = cleaned.split(".");
  if (rest.length > 0) return null;
  if (!/^\d*$/.test(majorPart)) return null;
  const major = Number(majorPart || "0");
  if (!Number.isSafeInteger(major)) return null;
  let minor = major * 100;
  if (fracPart !== undefined) {
    if (fracPart.length > 2 || !/^\d*$/.test(fracPart)) return null;
    const frac = Number((fracPart + "00").slice(0, 2));
    minor += frac;
  }
  return Number.isSafeInteger(minor) ? minor : null;
}

/** Basis points → percentage label, e.g. 1000 → "10%". */
export function formatBps(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

/** Rating display, e.g. 4.87 → "4.9". */
export function formatRating(avg: number): string {
  return avg.toFixed(1);
}

/** Turnaround, e.g. 3 → "3 days", 1 → "1 day". */
export function formatTurnaround(days: number): string {
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** Order numbers like "ET-2XK4P9". */
export function formatOrderNumber(seq: number): string {
  return `ET-${seq.toString(36).toUpperCase().padStart(6, "0")}`;
}
