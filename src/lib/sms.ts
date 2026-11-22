/**
 * SMS delivery interface (Step 4; transactional sends added in Step 11).
 *
 * Providers:
 * - DevSmsProvider — logs the code and returns it for on-screen display
 *   (clearly marked dev-only). Active while OTP_DEV_MODE=true or
 *   SMS_PROVIDER is unset.
 * - TermiiSmsProvider — real sends via api.ng.termii.com (D-116).
 *
 * Termii production notes (D-116):
 * - OTP/transactional traffic defaults to the DND ("transactional") route.
 *   Nigeria's Do-Not-Disturb lines silently drop messages sent on the
 *   cheaper generic promo route, and a large share of NG numbers have DND
 *   active — for sign-in codes, generic is effectively broken delivery.
 *   The DND route must be activated on the Termii account (support
 *   request) before it accepts `channel: "dnd"` sends.
 * - Sends carry a 10s abort timeout and one retry on 5xx / network errors
 *   (4xx never retries — bad key / drained wallet never gets better).
 * - Success bodies carry the wallet `balance`; below TERMII_BALANCE_WARN
 *   we log a warning so a drained wallet is noticed before sign-ins
 *   start failing. API key never appears in any log line.
 */

export interface SmsProvider {
  readonly name: string
  /** Send an OTP SMS. `devCode` is set only by the dev provider. */
  deliverOtp(phone: string, code: string): Promise<{ devCode?: string }>
  /** Send a transactional (notification) SMS. Optional — Step 11. */
  sendMessage?(phone: string, text: string): Promise<void>
}

class DevSmsProvider implements SmsProvider {
  readonly name = "dev-console"

  async deliverOtp(phone: string, code: string) {
    // Visible in the server log for terminal-based testing.
    console.info(`[dev-sms] OTP for ${phone}: ${code} (dev mode — not sent)`)
    return { devCode: code }
  }

  async sendMessage(phone: string, text: string) {
    console.info(`[dev-sms] to=${phone}: ${text}`)
  }
}

/** Termii failure with the HTTP status for retry decisions. */
class TermiiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = "TermiiError"
  }
}

/** Subset of Termii's send response we care about. */
interface TermiiSendResult {
  messageId?: string
  balance?: number
}

const TERMII_SEND_URL = "https://api.ng.termii.com/api/sms/send"
const TERMII_TIMEOUT_MS = 10_000
const TERMII_RETRY_DELAY_MS = 500

class TermiiSmsProvider implements SmsProvider {
  readonly name = "termii"

  private config(): { apiKey: string; sender: string; channel: string } {
    const apiKey = process.env.TERMII_API_KEY
    if (!apiKey) throw new Error("TERMII_API_KEY is not set")
    return {
      apiKey,
      sender: process.env.TERMII_SENDER_ID ?? "Fitisha",
      // "dnd" = transactional route — the only one that reaches DND lines.
      channel: process.env.TERMII_CHANNEL ?? "dnd",
    }
  }

  /** One POST; throws TermiiError (non-retryable 4xx) or a network error. */
  private async post(
    apiKey: string,
    sender: string,
    channel: string,
    to: string,
    sms: string,
  ): Promise<TermiiSendResult> {
    const res = await fetch(TERMII_SEND_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to, from: sender, sms, type: "plain", channel, api_key: apiKey }),
      signal: AbortSignal.timeout(TERMII_TIMEOUT_MS),
    })

    // 5xx means Termii itself hiccuped — retryable at the caller.
    if (res.status >= 500) throw new TermiiError(`Termii server error ${res.status}`, res.status)

    let body: Record<string, unknown> | null = null
    try {
      body = (await res.json()) as Record<string, unknown>
    } catch {
      body = null // non-JSON body — fall through to the status check
    }
    const detail = body && typeof body.message === "string" ? `: ${body.message}` : ""

    if (!res.ok) throw new TermiiError(`Termii error ${res.status}${detail}`, res.status)
    // Termii can answer 200 with a non-"ok" code (e.g. rejected send).
    if (body && typeof body.code === "string" && body.code !== "ok") {
      throw new TermiiError(`Termii rejected the send${detail || ` (${body.code})`}`, res.status)
    }

    return {
      messageId: typeof body?.message_id === "string" ? body.message_id : undefined,
      balance: typeof body?.balance === "number" ? body.balance : undefined,
    }
  }

  /** Post with one retry on network/5xx failures; 4xx never retries. */
  private async sendWithRetry(
    apiKey: string,
    sender: string,
    channel: string,
    to: string,
    sms: string,
  ): Promise<TermiiSendResult> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.post(apiKey, sender, channel, to, sms)
      } catch (err) {
        const retryable = !(err instanceof TermiiError) || err.status >= 500
        if (!retryable || attempt >= 2) throw err
        console.warn(`[termii] attempt ${attempt} failed (${(err as Error).message}) — retrying`)
        await new Promise((r) => setTimeout(r, TERMII_RETRY_DELAY_MS))
      }
    }
  }

  /** Log delivery + wallet balance; warn when the wallet runs low. */
  private report(result: TermiiSendResult): void {
    const id = result.messageId ?? "?"
    if (typeof result.balance !== "number") {
      console.info(`[termii] sent — message_id=${id}`)
      return
    }
    const warnBelow = Number(process.env.TERMII_BALANCE_WARN ?? 1000)
    const line = `[termii] sent — message_id=${id} balance=${result.balance}`
    if (result.balance < warnBelow) console.warn(`${line} — below TERMII_BALANCE_WARN, top up the wallet`)
    else console.info(line)
  }

  async deliverOtp(phone: string, code: string) {
    const { apiKey, sender, channel } = this.config()
    this.report(await this.sendWithRetry(apiKey, sender, channel, phone, `Your Fitisha code is ${code}. It expires in 10 minutes.`))
    return {} // real providers never return the code
  }

  async sendMessage(phone: string, text: string) {
    const { apiKey, sender, channel } = this.config()
    this.report(await this.sendWithRetry(apiKey, sender, channel, phone, text.slice(0, 300)))
  }
}

export function isDevDelivery(): boolean {
  return !process.env.SMS_PROVIDER || process.env.OTP_DEV_MODE === "true"
}

export function getSmsProvider(): SmsProvider {
  if (isDevDelivery()) return new DevSmsProvider()
  switch (process.env.SMS_PROVIDER) {
    case "termii":
      return new TermiiSmsProvider()
    default:
      throw new Error(`Unknown SMS_PROVIDER "${process.env.SMS_PROVIDER}"`)
  }
}
