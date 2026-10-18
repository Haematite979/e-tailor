/**
 * Payment provider interface (Step 9, spec 1/3.6).
 *
 * Paystack is the spec's default (cards, bank transfer, USSD); the
 * interface keeps Flutterwave/Stripe swappable later. No keys exist in
 * this environment, so `DevPaymentProvider` serves a clearly-labelled
 * local simulator page (/dev/pay) that posts a signed webhook to the
 * real endpoint — same honest-dev pattern as the OTP code display.
 * When PAYSTACK_SECRET_KEY is set, call sites switch to the real
 * provider with zero code changes.
 *
 * Money is integer minor units (kobo) end to end (spec 17).
 */
import { createHmac, randomInt } from "node:crypto"
import type { Prisma } from "@prisma/client"

import { db } from "@/lib/db"
import { readSettingInt, SETTING_COMMISSION_DEFAULT } from "@/lib/settings"
import type { PaymentStatus } from "@/lib/types"

export interface InitializeArgs {
  /** Our unique payment reference — idempotency key at the provider. */
  reference: string
  amountMinor: number
  currency: string
  /** Paystack requires an email; derived from phone if the user has none. */
  email: string
  /** Absolute URL the provider returns the customer to. */
  callbackUrl: string
}

export interface InitializeResult {
  authorizationUrl: string
}

export interface VerifyResult {
  status: PaymentStatus
  amountMinor: number | null
  /** Provider payload for audit trails (never trusted for amounts). */
  raw: unknown
}

export interface PaymentProvider {
  readonly name: string
  initializePayment(args: InitializeArgs): Promise<InitializeResult>
  verifyPayment(reference: string): Promise<VerifyResult>
}

// ---------------------------------------------------------------------------
// Paystack (production)
// ---------------------------------------------------------------------------

const PAYSTACK_BASE = "https://api.paystack.co"

class PaystackProvider implements PaymentProvider {
  readonly name = "paystack"

  private get secret(): string {
    const key = process.env.PAYSTACK_SECRET_KEY
    if (!key) throw new Error("PAYSTACK_SECRET_KEY is not set")
    return key
  }

  async initializePayment(args: InitializeArgs): Promise<InitializeResult> {
    const res = await fetch(`${PAYSTACK_BASE}/transaction/initialize`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        reference: args.reference,
        amount: args.amountMinor, // Paystack expects kobo for NGN — our minor units
        currency: args.currency,
        email: args.email,
        callback_url: args.callbackUrl,
      }),
    })
    if (!res.ok) {
      throw new Error(`Paystack initialize failed (${res.status})`)
    }
    const json = (await res.json()) as {
      status: boolean
      data?: { authorization_url: string }
    }
    if (!json.status || !json.data?.authorization_url) {
      throw new Error("Paystack initialize returned no authorization_url")
    }
    return { authorizationUrl: json.data.authorization_url }
  }

  async verifyPayment(reference: string): Promise<VerifyResult> {
    const res = await fetch(
      `${PAYSTACK_BASE}/transaction/verify/${encodeURIComponent(reference)}`,
      { headers: { Authorization: `Bearer ${this.secret}` } },
    )
    if (!res.ok) {
      // A missing/unreachable transaction stays PENDING — reconciliation
      // (deploy step) reconciles the rest. Never guess success.
      return { status: "PENDING", amountMinor: null, raw: { httpStatus: res.status } }
    }
    const json = (await res.json()) as {
      status: boolean
      data?: { status: string; amount: number }
    }
    const status = json.data?.status
    return {
      status:
        status === "success" ? "SUCCESS" : status === "failed" ? "FAILED" : "PENDING",
      amountMinor: typeof json.data?.amount === "number" ? json.data.amount : null,
      raw: json,
    }
  }
}

// ---------------------------------------------------------------------------
// Dev simulator (development only)
// ---------------------------------------------------------------------------

class DevPaymentProvider implements PaymentProvider {
  readonly name = "dev-sim"

  async initializePayment(args: InitializeArgs): Promise<InitializeResult> {
    const params = new URLSearchParams({
      reference: args.reference,
      amount: String(args.amountMinor),
      currency: args.currency,
      callback: args.callbackUrl,
    })
    return { authorizationUrl: `/dev/pay?${params.toString()}` }
  }

  async verifyPayment(_reference: string): Promise<VerifyResult> {
    // The dev simulator's source of truth is the webhook it posts; the
    // manual verify path is a Paystack-mode reconciliation tool.
    return { status: "PENDING", amountMinor: null, raw: { provider: "dev-sim" } }
  }
}

export function isDevPayments(): boolean {
  return !process.env.PAYSTACK_SECRET_KEY
}

export function getPaymentProvider(): PaymentProvider {
  return isDevPayments() ? new DevPaymentProvider() : new PaystackProvider()
}

// ---------------------------------------------------------------------------
// Commission (approved 1A + Step 15 D-081: editable platform default)
// ---------------------------------------------------------------------------

export const COMMISSION_BPS_DEFAULT = 1000 // 10% (README product spec)
export const COMMISSION_BPS_MIN = 0
export const COMMISSION_BPS_MAX = 5000 // 50% sanity ceiling

export const COMMISSION_BPS_BOUNDS = {
  min: COMMISSION_BPS_MIN,
  max: COMMISSION_BPS_MAX,
} as const

function validBps(n: number): boolean {
  return Number.isInteger(n) && n >= COMMISSION_BPS_MIN && n <= COMMISSION_BPS_MAX
}

/**
 * Sync fallback: tailor override > DEFAULT_COMMISSION_BPS env > hard
 * default. No database read — safe in render paths that must stay sync.
 * Money-moving paths use `resolveCommissionBpsTx` instead.
 */
export function resolveCommissionBps(tailorOverride: number | null): number {
  if (typeof tailorOverride === "number" && validBps(tailorOverride)) {
    return tailorOverride
  }
  const env = Number.parseInt(process.env.DEFAULT_COMMISSION_BPS ?? "", 10)
  if (Number.isInteger(env) && validBps(env)) {
    return env
  }
  return COMMISSION_BPS_DEFAULT
}

/**
 * Transactional resolution (Step 15, D-081): tailor override > the
 * admin-edited `commission.default` setting row > env > hard default.
 * Read inside the caller's transaction so the charged fee and every
 * preview built from this function can never disagree.
 */
export async function resolveCommissionBpsTx(
  tx: Prisma.TransactionClient | typeof db,
  tailorOverride: number | null,
): Promise<number> {
  if (typeof tailorOverride === "number" && validBps(tailorOverride)) {
    return tailorOverride
  }
  const setting = await readSettingInt(tx, SETTING_COMMISSION_DEFAULT, COMMISSION_BPS_BOUNDS)
  if (setting !== null) return setting
  return resolveCommissionBps(null)
}

// ---------------------------------------------------------------------------
// References & webhook signatures
// ---------------------------------------------------------------------------

/**
 * Unique payment reference. `Payment.providerRef` is unique in the schema —
 * the idempotency key the webhook keys on (spec 3.6: "idempotency keys on
 * all payment calls").
 */
export function newPaymentReference(): string {
  const time = Date.now().toString(36).toUpperCase()
  let rand = ""
  for (let i = 0; i < 6; i++) rand += "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[randomInt(36)]
  return `ETP-${time}-${rand}`
}

/** Secret used to sign/verify webhooks for the ACTIVE provider mode. */
export function webhookSecret(): string {
  if (!isDevPayments()) return process.env.PAYSTACK_SECRET_KEY!
  return process.env.DEV_WEBHOOK_SECRET ?? "dev-webhook-secret"
}

/** Paystack webhook signature: HMAC-SHA512 of the raw body (spec 13). */
export function signWebhook(rawBody: string): string {
  return createHmac("sha512", webhookSecret()).update(rawBody).digest("hex")
}
