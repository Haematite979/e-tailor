/**
 * Payout provider interface (Step 13, spec 3.6/3.12).
 *
 * Moves money FROM the platform TO a tailor's bank account. Paystack is
 * the spec's provider (Transfers API: resolve → transfer recipient →
 * transfer); the interface keeps it swappable like the payment side
 * (src/lib/payments.ts).
 *
 * No keys exist in this environment, so `DevPayoutProvider` accepts every
 * call and the settlement truth comes from the dev simulator page
 * (/dev/payout) posting a signed webhook to the real endpoint — the same
 * honest-dev pattern as /dev/pay. With PAYSTACK_SECRET_KEY set, call
 * sites switch to the real provider with zero code changes and the
 * simulator 404s.
 *
 * Money is integer minor units (kobo) end to end (spec 17).
 */
import { randomInt } from "node:crypto"

const PAYSTACK_BASE = "https://api.paystack.co"

export interface ResolveAccountArgs {
  bankCode: string
  accountNumber: string
}

export interface CreateRecipientArgs {
  bankCode: string
  accountNumber: string
  /** The account name the tailor typed (already provider-verified). */
  name: string
}

export interface InitiateTransferArgs {
  /** Our unique transfer reference — the payout webhook keys on it. */
  reference: string
  amountMinor: number
  currency: string
  recipientCode: string
  reason: string
}

/**
 * Payout rail. `resolveAccountName` returning null means "this provider
 * mode cannot verify names" (dev simulator) — the caller skips the
 * name-match check rather than lying about verification.
 */
export interface PayoutProvider {
  readonly name: string
  resolveAccountName(args: ResolveAccountArgs): Promise<string | null>
  createTransferRecipient(args: CreateRecipientArgs): Promise<string>
  initiateTransfer(args: InitiateTransferArgs): Promise<void>
}

/**
 * The provider already accepted a transfer with this reference (a
 * previous attempt crashed between the provider call and our status
 * flip). NOT a failure — the transfer is in flight and the payout webhook
 * will settle it. Only real providers can produce this.
 */
export class DuplicateTransferError extends Error {
  constructor(reference: string) {
    super(`transfer with reference ${reference} already exists at the provider`)
    this.name = "DuplicateTransferError"
  }
}

// ---------------------------------------------------------------------------
// Paystack (production)
// ---------------------------------------------------------------------------

class PaystackPayoutProvider implements PayoutProvider {
  readonly name = "paystack"

  private get secret(): string {
    const key = process.env.PAYSTACK_SECRET_KEY
    if (!key) throw new Error("PAYSTACK_SECRET_KEY is not set")
    return key
  }

  async resolveAccountName(args: ResolveAccountArgs): Promise<string | null> {
    const url = `${PAYSTACK_BASE}/bank/resolve?account_number=${encodeURIComponent(
      args.accountNumber,
    )}&bank_code=${encodeURIComponent(args.bankCode)}`
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${this.secret}` },
    })
    if (!res.ok) {
      // Unresolvable account: let the caller show an honest error. A
      // transient outage also lands here — the tailor can retry.
      throw new Error(`Paystack bank resolve failed (${res.status})`)
    }
    const json = (await res.json()) as { status: boolean; data?: { account_name?: string } }
    if (!json.status || !json.data?.account_name) return null
    return json.data.account_name
  }

  async createTransferRecipient(args: CreateRecipientArgs): Promise<string> {
    const res = await fetch(`${PAYSTACK_BASE}/transferrecipient`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type: "nuban",
        name: args.name,
        account_number: args.accountNumber,
        bank_code: args.bankCode,
        currency: "NGN",
      }),
    })
    if (!res.ok) {
      throw new Error(`Paystack transfer recipient failed (${res.status})`)
    }
    const json = (await res.json()) as {
      status: boolean
      data?: { recipient_code?: string }
    }
    if (!json.status || !json.data?.recipient_code) {
      throw new Error("Paystack returned no recipient_code")
    }
    return json.data.recipient_code
  }

  async initiateTransfer(args: InitiateTransferArgs): Promise<void> {
    const res = await fetch(`${PAYSTACK_BASE}/transfer`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        source: "balance",
        amount: args.amountMinor, // kobo for NGN — our minor units
        recipient: args.recipientCode,
        reason: args.reason,
        reference: args.reference, // our idempotency key at the provider
        currency: args.currency,
      }),
    })
    if (!res.ok) {
      // A duplicate reference means a previous attempt already created
      // this transfer (crash between the provider call and our flip) —
      // distinguishable from a real rejection, because the transfer IS
      // in flight and the webhook will settle it.
      if (res.status >= 400 && res.status < 500) {
        const text = await res.text().catch(() => "")
        if (/already|duplicate|exist/i.test(text)) {
          throw new DuplicateTransferError(args.reference)
        }
      }
      // 4xx (bad recipient, insufficient balance) throws — the caller
      // fails the payout honestly; 5xx throws too and the retry sweep
      // with backoff picks it up (spec 5).
      throw new Error(`Paystack transfer failed (${res.status})`)
    }
    const json = (await res.json()) as { status: boolean }
    if (!json.status) throw new Error("Paystack transfer was rejected")
    // Accepted ≠ paid: transfer.success/failed/reversed webhooks settle it.
  }
}

// ---------------------------------------------------------------------------
// Dev simulator (development only)
// ---------------------------------------------------------------------------

class DevPayoutProvider implements PayoutProvider {
  readonly name = "dev-sim"

  async resolveAccountName(_args: ResolveAccountArgs): Promise<string | null> {
    // The simulator has no bank directory — names cannot be verified.
    // The caller skips the match check (and says so in the UI) instead
    // of pretending a verification happened.
    return null
  }

  async createTransferRecipient(args: CreateRecipientArgs): Promise<string> {
    // Deterministic fake code; the last4 keeps it unique per account.
    return `dev-rcp-${args.bankCode}-${args.accountNumber.slice(-4)}`
  }

  async initiateTransfer(_args: InitiateTransferArgs): Promise<void> {
    // "Accepted" — settlement truth arrives via /dev/payout posting the
    // signed webhook, exercising the real signature-verify → idempotency
    // → ledger path end to end.
  }
}

export function isDevPayouts(): boolean {
  // Same key gates payments — one provider config for the whole rail.
  return !process.env.PAYSTACK_SECRET_KEY
}

export function getPayoutProvider(): PayoutProvider {
  return isDevPayouts() ? new DevPayoutProvider() : new PaystackPayoutProvider()
}

// ---------------------------------------------------------------------------
// References
// ---------------------------------------------------------------------------

/** Unique transfer reference (Payout.providerRef, unique in the schema). */
export function newPayoutReference(): string {
  const time = Date.now().toString(36).toUpperCase()
  let rand = ""
  for (let i = 0; i < 6; i++) rand += "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[randomInt(36)]
  return `ETY-${time}-${rand}`
}

// ---------------------------------------------------------------------------
// Env knobs (all documented in .env.example)
// ---------------------------------------------------------------------------

export type PayoutKnobs = {
  /** Minimum withdrawal in minor units (spec 5: "minimum threshold"). */
  minMinor: number
  /** Weekly auto-payout enabled (spec 5: "weekly by default"). */
  auto: boolean
  /** Provider attempts before a payout is terminally failed. */
  retryMax: number
  /** A PENDING payout older than this is crash-stuck → sweep re-drives it. */
  stuckMinutes: number
  /** Auto payouts fire at most this often per tailor (days). */
  weeklyDays: number
}

export function payoutKnobs(): PayoutKnobs {
  const naira = Number.parseInt(process.env.PAYOUT_MIN_NAIRA ?? "", 10)
  const retryMax = Number.parseInt(process.env.PAYOUT_RETRY_MAX ?? "", 10)
  const stuck = Number.parseInt(process.env.PAYOUT_STUCK_MINUTES ?? "", 10)
  const weekly = Number.parseInt(process.env.PAYOUT_WEEKLY_DAYS ?? "", 10)
  return {
    minMinor: Number.isInteger(naira) && naira > 0 ? naira * 100 : 500_000, // ₦5,000
    auto: (process.env.PAYOUT_AUTO ?? "true").toLowerCase() !== "false",
    retryMax: Number.isInteger(retryMax) && retryMax >= 1 ? retryMax : 3,
    stuckMinutes: Number.isInteger(stuck) && stuck >= 1 ? stuck : 30,
    weeklyDays: Number.isInteger(weekly) && weekly >= 1 ? weekly : 6,
  }
}

/** Backoff before a FAILED payout may be retried: 2^attempts hours, ≤ 24h. */
export function payoutRetryBackoffMs(attempts: number): number {
  return Math.min(24, Math.pow(2, Math.max(1, attempts))) * 3_600_000
}
