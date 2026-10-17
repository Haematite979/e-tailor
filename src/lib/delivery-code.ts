/**
 * Delivery confirmation codes (Step 10, spec 3.10 "proof of delivery:
 * photo + customer confirmation code (OTP)").
 *
 * STATELESS by design: the code is an HMAC of the order id under a
 * dedicated key (derived from DELIVERY_CODE_SECRET, falling back to
 * NEXTAUTH_SECRET — the same secret-derivation discipline as the KYC URL
 * signer). No schema change, no storage, no expiry bookkeeping:
 *
 * - the customer's order page DERIVES and displays the code once the
 *   order is being handed over (READY_FOR_DELIVERY … DELIVERED)
 * - the tailor's "mark delivered" action re-derives and timing-safe
 *   compares what the customer reads out
 *
 * Deterministic per order (stable across reloads — the customer can find
 * it again), scoped to TAILOR_DELIVERY handovers where the tailor must
 * prove the garment reached the customer. DROPOFF/PICKUP hand overs
 * happen at the shop, so those paths mark delivery directly.
 */
import { createHmac, timingSafeEqual } from "node:crypto"

function codeKey(): string {
  return createHmac(
    "sha256",
    process.env.DELIVERY_CODE_SECRET ?? process.env.NEXTAUTH_SECRET ?? "dev-only-insecure-key",
  )
    .update("delivery-code:v1")
    .digest("hex")
}

/** The 6-digit code for an order (stable for the order's lifetime). */
export function deliveryCode(orderId: string): string {
  const digest = createHmac("sha256", codeKey()).update(`order:${orderId}`).digest("hex")
  // First 32 bits of the digest → 000000–999999, evenly via modulo 1,000,000
  const n = Number.parseInt(digest.slice(0, 8), 16) % 1_000_000
  return n.toString().padStart(6, "0")
}

/** Timing-safe check of a customer-read-out code. */
export function verifyDeliveryCode(orderId: string, code: unknown): boolean {
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) return false
  const expected = Buffer.from(deliveryCode(orderId), "utf8")
  const given = Buffer.from(code, "utf8")
  return expected.length === given.length && timingSafeEqual(expected, given)
}
