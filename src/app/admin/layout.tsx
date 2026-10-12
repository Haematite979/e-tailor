import { redirect } from "next/navigation"

import { ForbiddenCard } from "@/components/forbidden-card"
import { guardRole } from "@/lib/rbac"

/**
 * /admin/** requires the ADMIN role, enforced against the database on every
 * request (spec Section 13). Admin actions get audit logging in Step 15.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const guard = await guardRole("ADMIN", "/admin")
  if (!guard.ok) {
    if (guard.reason === "unauthenticated") {
      redirect("/signin?callbackUrl=%2Fadmin")
    }
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 py-16 sm:px-6">
        <ForbiddenCard area="the admin console" />
      </div>
    )
  }
  return <>{children}</>
}
