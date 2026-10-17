/**
 * Off-platform leakage detection (Step 11, spec 3.7).
 *
 * Pre-payment chat only: detect phone numbers, emails and links, then
 * NUDGE — never block and never accuse. The message still sends; the
 * sender sees a calm inline banner, and an audit row records the signal
 * for the Step 15 fraud pass. Paid/order-scoped conversations are exempt
 * (tailors legitimately share courier links etc. once money is escrowed).
 *
 * Regexes favour false negatives over false positives: "e-tailor",
 * prices ("₦2,000"), order numbers and version strings must not trigger.
 */

export type LeakageKind = "phone" | "email" | "link"

export type LeakageHit = { kind: LeakageKind; matched: string }

// Nigerian mobiles: 070x/080x/081x/090x/091x + 10 more digits (11 total),
// with optional spaces/dashes between groups ("0706 000 1234"), or the
// +234 international form. Word-boundary anchored so an id or a price
// can't accidentally match.
const NG_LOCAL = /\b0[7-9][01](?:[\s-]?\d){8}\b/
const NG_INTL = /\+?234[789][01]\d{8}\b/
// Any other international number: a literal + followed by 7–15 digits
// (spaces/dashes tolerated inside).
const GENERIC_INTL = /\+\d[\d\s-]{6,17}\d/

const EMAIL = /[^\s@;:,]+@[^\s@;:,]+\.[a-z]{2,}/i

// Links: explicit schemes or a www. prefix. Bare "example.com" is NOT
// flagged (too many false positives on ordinary words at demo scale).
const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"')]+/i

/**
 * Patterns in evaluation order. Links run BEFORE phones so a wa.me /
 * t.me URL classifies as a link (the accurate nudge), while a bare
 * +234… still reports as a phone.
 */
const PATTERNS: { kind: LeakageKind; re: RegExp }[] = [
  { kind: "email", re: EMAIL },
  { kind: "link", re: LINK },
  { kind: "phone", re: NG_LOCAL },
  { kind: "phone", re: NG_INTL },
  { kind: "phone", re: GENERIC_INTL },
]

/** Detect off-platform contact info in a message body. */
export function detectLeakage(body: string): LeakageHit | null {
  const text = body ?? ""
  for (const { kind, re } of PATTERNS) {
    const m = re.exec(text)
    if (m) return { kind, matched: m[0] }
  }
  return null
}

/** Calm, non-accusatory banner copy (spec 3.7 wording requirement). */
export function leakageBanner(kind: LeakageKind): string {
  switch (kind) {
    case "phone":
      return "It looks like you shared a phone number. For your protection, keep chat and payment here on e-Tailor — payments made off-platform aren't covered by escrow or our dispute process. Your message was still sent."
    case "email":
      return "It looks like you shared an email address. For your protection, keep chat and payment here on e-Tailor — payments made off-platform aren't covered by escrow or our dispute process. Your message was still sent."
    case "link":
      return "It looks like you shared a link. For your protection, keep chat and payment here on e-Tailor — payments made off-platform aren't covered by escrow or our dispute process. Your message was still sent."
  }
}

/**
 * Is this conversation still "pre-payment"? Order chats are checked while
 * the order hasn't reached PAID_ESCROW yet (REQUESTED / QUOTED /
 * ACCEPTED); listing inquiries (no order) are always checked.
 */
export function isPrePayment(orderStatus: string | null | undefined): boolean {
  if (orderStatus === null || orderStatus === undefined) return true
  return orderStatus === "REQUESTED" || orderStatus === "QUOTED" || orderStatus === "ACCEPTED"
}
