/**
 * SMS delivery interface (Step 4; transactional sends added in Step 11).
 *
 * The spec's default providers are Termii/Twilio (Section 1). No keys exist
 * in this environment, so `DevSmsProvider` logs the code and returns it for
 * on-screen display (clearly marked as dev-only). When SMS_PROVIDER is set
 * with real keys, swap the implementation here — the call sites don't change.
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

class TermiiSmsProvider implements SmsProvider {
  readonly name = "termii"

  async deliverOtp(phone: string, code: string) {
    const apiKey = process.env.TERMII_API_KEY
    const sender = process.env.TERMII_SENDER_ID ?? "E-Tailor"
    if (!apiKey) throw new Error("TERMII_API_KEY is not set")
    const res = await fetch("https://api.ng.termii.com/api/sms/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: phone,
        from: sender,
        sms: `Your E-Tailor code is ${code}. It expires in 10 minutes.`,
        type: "plain",
        channel: "generic",
        api_key: apiKey,
      }),
    })
    if (!res.ok) throw new Error(`Termii error ${res.status}`)
    return {}
  }

  async sendMessage(phone: string, text: string) {
    const apiKey = process.env.TERMII_API_KEY
    const sender = process.env.TERMII_SENDER_ID ?? "E-Tailor"
    if (!apiKey) throw new Error("TERMII_API_KEY is not set")
    const res = await fetch("https://api.ng.termii.com/api/sms/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        to: phone,
        from: sender,
        sms: text.slice(0, 300),
        type: "plain",
        channel: "generic",
        api_key: apiKey,
      }),
    })
    if (!res.ok) throw new Error(`Termii error ${res.status}`)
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
