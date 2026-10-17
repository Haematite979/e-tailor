"use client"

/**
 * Notification preferences form (Step 11, spec 3.11 "user-level
 * preferences per event type"). v1 matrix: two channels (email, SMS) ×
 * three categories (orders, messages, money). The in-app bell is always
 * on — it's core UX, not a subscribable channel (D-053).
 */
import * as React from "react"
import { useTransition } from "react"
import { toast } from "sonner"

import { updateNotificationPrefsAction } from "@/app/actions/notifications"
import type { ChannelPrefs } from "@/lib/notify"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

const CATEGORIES: { key: keyof ChannelPrefs; label: string; hint: string }[] = [
  {
    key: "orders",
    label: "Orders",
    hint: "Requests, quotes, acceptances, milestones, delivery, due-date reminders",
  },
  { key: "messages", label: "Messages", hint: "New chat messages from customers or tailors" },
  {
    key: "money",
    label: "Money",
    hint: "Escrow payments, refunds, releases, payouts (when they land)",
  },
]

export function NotificationPrefsForm({ initial }: { initial: { email: ChannelPrefs; sms: ChannelPrefs } }) {
  const [email, setEmail] = React.useState(initial.email)
  const [sms, setSms] = React.useState(initial.sms)
  const [pending, startTransition] = useTransition()
  const [saved, setSaved] = React.useState(false)

  const dirty = JSON.stringify(email) !== JSON.stringify(initial.email) || JSON.stringify(sms) !== JSON.stringify(initial.sms)

  function save() {
    startTransition(async () => {
      const res = await updateNotificationPrefsAction({ email, sms })
      if (res.ok) {
        setSaved(true)
        toast.success("Notification preferences saved")
      } else {
        toast.error(res.error)
      }
    })
  }

  function renderMatrix(
    channel: "email" | "sms",
    values: ChannelPrefs,
    setValues: React.Dispatch<React.SetStateAction<ChannelPrefs>>,
    note: string,
  ) {
    return (
      <fieldset className="rounded-xl border border-border bg-surface p-4 sm:p-5">
        <legend className="px-1 text-small font-semibold">{channel === "email" ? "Email" : "SMS"}</legend>
        <p className="mb-3 text-small text-muted-foreground">{note}</p>
        <div className="flex flex-col gap-3">
          {CATEGORIES.map((cat) => (
            <label
              key={cat.key}
              className={cn(
                "flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-border bg-surface-2/50 p-3",
                "transition-colors duration-150 ease-out hover:bg-surface-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent",
              )}
            >
              <span className="min-w-0">
                <span className="block text-small font-medium">{cat.label}</span>
                <span className="mt-0.5 block text-micro text-muted-foreground">{cat.hint}</span>
              </span>
              <input
                type="checkbox"
                checked={values[cat.key]}
                onChange={(e) => {
                  setValues((v) => ({ ...v, [cat.key]: e.target.checked }))
                  setSaved(false)
                }}
                className="mt-1 size-5 shrink-0 accent-[var(--accent)]"
              />
            </label>
          ))}
        </div>
      </fieldset>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-small text-muted-foreground">
        The in-app bell always shows order updates — choose which events also reach you by email or SMS.
      </p>
      {renderMatrix("email", email, setEmail, "Sent to your email address.")}
      {renderMatrix("sms", sms, setSms, "Sent to your phone (message rates may apply).")}
      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={pending || !dirty} aria-busy={pending}>
          Save preferences
        </Button>
        {saved && !dirty && <p className="text-small text-success">Saved ✓</p>}
      </div>
    </div>
  )
}
