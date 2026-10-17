/**
 * /account/settings — notification preferences (Step 11, spec 2.1
 * "/account/settings"). Account basics (name, phone, sign-out) live in
 * the account menu; this page owns the Step 11 channel matrix.
 */
import { NotificationPrefsForm } from "@/components/notifications/prefs-form"
import { db } from "@/lib/db"
import { parsePrefs } from "@/lib/notify"
import { requireUser } from "@/lib/rbac"

export const metadata = { title: "Settings" }

export default async function SettingsPage() {
  const user = await requireUser("/account/settings")

  const row = await db.user.findUnique({
    where: { id: user.id },
    select: { notificationPrefs: true, email: true, phone: true },
  })

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-8 sm:px-6">
      <h1 className="font-display text-h2">Settings</h1>
      <p className="mt-1 text-small text-muted-foreground">
        How you hear about orders, messages and money.
      </p>

      <section className="mt-6 flex flex-col gap-4" aria-label="Notification preferences">
        <h2 className="font-display text-h3">Notifications</h2>
        <NotificationPrefsForm initial={parsePrefs(row?.notificationPrefs)} />
        {(!row?.email || !row?.phone) && (
          <p className="text-small text-muted-foreground">
            {row?.email ? "" : "Add an email address to receive email notifications. "}
            {row?.phone ? "" : "SMS needs a phone number on the account."}
          </p>
        )}
      </section>
    </div>
  )
}
