"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { signIn } from "next-auth/react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { SigninDoodles } from "@/components/doodles"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { normalizeNgPhone, formatPhoneForDisplay } from "@/lib/phone"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft02Icon, InformationCircleIcon, ShieldCheckIcon } from "@hugeicons/core-free-icons"

type DemoAccount = { label: string; phone: string }

const RESEND_SECONDS = 60

/**
 * Two-step phone-OTP sign-in (spec 3.1 / Section 9):
 * - visible labels, inline validation on blur, aria wiring via <Field>
 * - correct inputmode/autocomplete (tel / one-time-code)
 * - steps slide 200ms ease-out in the direction of travel (.form-step)
 * - protects against double-submits; loading state on the acting button
 */
export function SignInForm({
  nextUrl,
  devMode,
  demoAccounts,
}: {
  nextUrl: string
  devMode: boolean
  demoAccounts?: DemoAccount[]
}) {
  const router = useRouter()

  const [step, setStep] = React.useState<"phone" | "code">("phone")
  const [dir, setDir] = React.useState<"forward" | "back">("forward")
  const [phone, setPhone] = React.useState("")
  const [code, setCode] = React.useState("")

  const [phoneError, setPhoneError] = React.useState<string | undefined>()
  const [codeError, setCodeError] = React.useState<string | undefined>()
  const [requesting, setRequesting] = React.useState(false)
  const [verifying, setVerifying] = React.useState(false)

  const [devCode, setDevCode] = React.useState<string | null>(null)
  const [resendIn, setResendIn] = React.useState(0)
  const codeRef = React.useRef<HTMLInputElement>(null)

  // Resend countdown — plain text updates, tabular numerals.
  React.useEffect(() => {
    if (resendIn <= 0) return
    const t = setInterval(() => setResendIn((s) => s - 1), 1000)
    return () => clearInterval(t)
  }, [resendIn])

  function validatePhone(value: string): string | undefined {
    if (!normalizeNgPhone(value)) {
      return "Enter a Nigerian mobile number, e.g. 0801 234 5678."
    }
    return undefined
  }

  async function requestCode(targetPhone = phone) {
    const error = validatePhone(targetPhone)
    setPhoneError(error)
    if (error) return

    setRequesting(true)
    try {
      const res = await fetch("/api/auth/otp/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: targetPhone }),
      })
      const data = (await res.json()) as {
        error?: string
        devCode?: string
      }
      if (!res.ok) {
        setPhoneError(data.error ?? "Could not send the code. Try again.")
        return
      }
      setDir("forward")
      setStep("code")
      setCode("")
      setCodeError(undefined)
      setDevCode(devMode ? (data.devCode ?? null) : null)
      setResendIn(RESEND_SECONDS)
      const normalized = normalizeNgPhone(targetPhone)
      toast.success(`Code sent to ${normalized ? formatPhoneForDisplay(normalized) : targetPhone}`)
      // Focus the code input after the step swap.
      requestAnimationFrame(() => codeRef.current?.focus())
    } catch {
      setPhoneError("Network problem. Check your connection and try again.")
    } finally {
      setRequesting(false)
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault()
    if (!/^\d{6}$/.test(code)) {
      setCodeError("Enter the 6-digit code from the SMS.")
      return
    }
    setVerifying(true)
    setCodeError(undefined)
    try {
      const res = await signIn("phone-otp", {
        phone,
        code,
        redirect: false,
      })
      if (!res || res.error) {
        setCodeError("That code didn't match or has expired. Request a new one if needed.")
        return
      }
      toast.success("Signed in")
      router.push(nextUrl)
      router.refresh()
    } catch {
      setCodeError("Network problem. Check your connection and try again.")
    } finally {
      setVerifying(false)
    }
  }

  return (
    <div className="rise relative flex flex-col gap-6">
      <SigninDoodles />
      <div className="relative flex flex-col gap-2 text-center">
        <h1 className="font-display text-h2">
          {step === "phone" ? "Welcome to Fitisha" : "Enter your code"}
        </h1>
        <p className="text-body text-muted-foreground">
          {step === "phone"
            ? "Sign in with your phone number — no password needed."
            : `We sent a 6-digit code by SMS${
                normalizeNgPhone(phone) ? ` to ${formatPhoneForDisplay(normalizeNgPhone(phone)! )}` : ""
              }.`}
        </p>
      </div>

      {step === "phone" ? (
        <form
          key="step-phone"
          data-dir={dir}
          className="form-step flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault()
            void requestCode()
          }}
          noValidate
        >
          <Field
            label="Phone number"
            hint="Nigerian mobile, e.g. 0801 234 5678"
            error={phoneError}
          >
            <Input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="0801 234 5678"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              onBlur={() => {
                if (phone.trim()) setPhoneError(validatePhone(phone))
              }}
              disabled={requesting}
              required
            />
          </Field>

          <Button type="submit" size="lg" loading={requesting} disabled={requesting}>
            Send code
          </Button>

          {demoAccounts ? (
            <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border bg-surface-2 p-3">
              <p className="flex items-center gap-1.5 text-small text-muted-foreground">
                <HugeiconsIcon icon={InformationCircleIcon} className="size-3.5 shrink-0" aria-hidden="true" />
                Dev build — try a seeded account:
              </p>
              <div className="flex flex-wrap gap-2">
                {demoAccounts.map((demo) => (
                  <button
                    key={demo.phone}
                    type="button"
                    onClick={() => {
                      setPhone(demo.phone)
                      setPhoneError(undefined)
                    }}
                    className="pressable rounded-full border border-border bg-surface px-3 py-1.5 text-small font-medium text-foreground"
                  >
                    {demo.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </form>
      ) : (
        <form
          key="step-code"
          data-dir={dir}
          className="form-step flex flex-col gap-5"
          onSubmit={verify}
          noValidate
        >
          <Field
            label="6-digit code"
            hint="It expires in 10 minutes."
            error={codeError}
          >
            <Input
              ref={codeRef}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="······"
              maxLength={6}
              value={code}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 6)
                setCode(digits)
                if (codeError) setCodeError(undefined)
              }}
              disabled={verifying}
              className="text-center text-h3 tracking-[0.5em] tabular-nums"
              required
            />
          </Field>

          {devCode ? (
            <button
              type="button"
              onClick={() => setCode(devCode)}
              className="pressable self-start rounded-md border border-dashed border-warning/50 bg-surface-2 px-3 py-2 text-left text-small"
            >
              <span className="flex items-center gap-1.5 text-muted-foreground">
                <HugeiconsIcon icon={InformationCircleIcon} className="size-3.5 shrink-0" aria-hidden="true" />
                Dev build — SMS is off. Code:{" "}
                <span className="font-semibold tabular-nums text-foreground">{devCode}</span>
              </span>
            </button>
          ) : null}

          <Button type="submit" size="lg" loading={verifying} disabled={verifying}>
            Verify and sign in
          </Button>

          <div className="flex items-center justify-between gap-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDir("back")
                setStep("phone")
                setCodeError(undefined)
              }}
              disabled={verifying}
            >
              <HugeiconsIcon icon={ArrowLeft02Icon} className="size-4" aria-hidden="true" />
              Back
            </Button>
            {resendIn > 0 ? (
              <p className="text-small text-muted-foreground">
                Resend code in <span className="tabular-nums">{resendIn}s</span>
              </p>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void requestCode()}
                disabled={requesting}
              >
                Resend code
              </Button>
            )}
          </div>
        </form>
      )}

      <p className="flex items-start justify-center gap-1.5 text-center text-small text-muted-foreground">
        <HugeiconsIcon icon={ShieldCheckIcon} className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
        New here? Your account is created automatically — you only pay when you
        place an order.
      </p>
    </div>
  )
}
