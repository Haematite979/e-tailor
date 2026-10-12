import type { Metadata } from "next"
import { redirect } from "next/navigation"

import { SignInForm } from "@/components/auth/signin-form"
import {
  getActiveRole,
  getCurrentUser,
  roleHome,
  safeNextPath,
} from "@/lib/rbac"
import { isDevDelivery } from "@/lib/sms"

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in to E-Tailor with your phone number.",
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string }>
}) {
  const params = await searchParams
  const requested = safeNextPath(params.callbackUrl, "")

  // Already signed in? Go straight to the requested page or the active area.
  const user = await getCurrentUser()
  if (user) {
    redirect(requested || roleHome(await getActiveRole(user)))
  }

  return (
    <div className="mx-auto w-full max-w-md px-4 py-12 sm:py-16">
      <SignInForm
        nextUrl={requested || "/after-signin"}
        devMode={isDevDelivery()}
        demoAccounts={
          isDevDelivery()
            ? [
                { label: "Ngozi · customer", phone: "08012345678" },
                { label: "Amaka · tailor", phone: "08000000002" },
                { label: "Admin", phone: "08000000001" },
              ]
            : undefined
        }
      />
    </div>
  )
}
