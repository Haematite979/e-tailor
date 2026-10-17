/**
 * Email delivery interface (Step 11, spec 3.11 — Resend is the spec's
 * default provider). Mirrors the SmsProvider pattern from Step 4: a dev
 * provider logs to the server console (no keys exist in this environment)
 * and the real provider activates from env vars — call sites never change.
 *
 * Notification emails are plain-text-first (transactional, mobile-heavy
 * audience); HTML templates can be added behind the same interface later.
 */

export interface EmailProvider {
  readonly name: string
  send(input: { to: string; subject: string; text: string }): Promise<void>
}

class DevEmailProvider implements EmailProvider {
  readonly name = "dev-console"

  async send({ to, subject, text }: { to: string; subject: string; text: string }) {
    console.info(`[dev-email] to=${to} subject="${subject}"\n${text}`)
  }
}

class ResendEmailProvider implements EmailProvider {
  readonly name = "resend"

  async send({ to, subject, text }: { to: string; subject: string; text: string }) {
    const apiKey = process.env.RESEND_API_KEY
    const from = process.env.EMAIL_FROM ?? "E-Tailor <notifications@e-tailor.ng>"
    if (!apiKey) throw new Error("RESEND_API_KEY is not set")
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to, subject, text }),
    })
    if (!res.ok) throw new Error(`Resend error ${res.status}: ${await res.text()}`)
  }
}

export function getEmailProvider(): EmailProvider {
  if (process.env.EMAIL_PROVIDER === "resend" && process.env.RESEND_API_KEY) {
    return new ResendEmailProvider()
  }
  return new DevEmailProvider()
}
