/**
 * Shared domain types. Fields that the Prisma sketch keeps as String/Json
 * (SQLite dev limitation for lists) are typed here as unions so app code
 * gets full type safety.
 */

export type Role = "CUSTOMER" | "TAILOR" | "ADMIN"

/** Trust badges shown on cards (spec 3.1). */
export type TailorBadge = "VERIFIED" | "TOP_RATED" | "FAST_RESPONDER" | "NEW"

export type FulfilmentMethod = "DROPOFF" | "PICKUP" | "TAILOR_DELIVERY" | "COURIER"

export type FabricSource = "CUSTOMER" | "TAILOR"

/**
 * Who supplies the fabric for a custom request (D-112). "EITHER" is board
 * vocabulary — the brief hasn't decided yet and invites the tailor's take;
 * it collapses to CUSTOMER | TAILOR when the awarded order is placed.
 */
export type FabricSourceChoice = "CUSTOMER" | "TAILOR" | "EITHER"

export type PaymentKind = "ESCROW_DEPOSIT" | "BALANCE" | "REFUND"

export type PaymentStatus = "PENDING" | "SUCCESS" | "FAILED"

export type QuoteStatus = "PENDING" | "ACCEPTED" | "DECLINED" | "EXPIRED"

export type KycStatus = "PENDING" | "APPROVED" | "REJECTED"

export type DisputeResolution = "FULL_REFUND" | "PARTIAL_REFUND" | "REDO" | "RELEASE"

/** Ledger account identifiers (append-only double-entry). */
export type LedgerAccount =
  | "CASH"
  | "ESCROW"
  | "PLATFORM_FEE"
  | "PROMO_EXPENSE"
  | "TAILOR_PENDING"
  | "TAILOR_AVAILABLE"
  | "PAYOUTS"
  | "REFUNDS"

/** View-model for the tailor card. */
export type TailorCardData = {
  id: string
  slug: string
  businessName: string
  location: string
  ratingAvg: number
  ratingCount: number
  responseMinutesAvg: number | null
  verified: boolean
  fromPriceMinor: number
  turnaroundDays: number
  currency: string
  coverImage: string
  coverCaption: string
  /** Search-result extras (Step 7) — optional so plain cards stay compatible. */
  distanceKm?: number | null
  badges?: TailorBadge[]
  matched?: {
    slug: string
    title: string
    fromPriceMinor: number
    turnaroundDays: number
  }[]
}
