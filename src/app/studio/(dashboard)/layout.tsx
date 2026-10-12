import { redirect } from "next/navigation"

import { guardRole } from "@/lib/rbac"

/**
 * The tailor dashboard itself requires the TAILOR role. Users without it
 * are pointed at the onboarding wizard (the marketplace growth path) —
 * never a dead end.
 */
export default async function StudioDashboardLayout({ children }: { children: React.ReactNode }) {
  const guard = await guardRole("TAILOR", "/studio")
  if (!guard.ok) {
    if (guard.reason === "unauthenticated") {
      redirect("/signin?callbackUrl=%2Fstudio")
    }
    redirect("/studio/onboarding")
  }
  return <>{children}</>
}
