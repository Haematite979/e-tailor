import type { Metadata } from "next"
import { redirect } from "next/navigation"

import { AdminNav } from "@/components/admin/admin-nav"
import { ForbiddenCard } from "@/components/forbidden-card"
import { guardRole } from "@/lib/rbac"

export const metadata: Metadata = {
  title: "Admin console",
  robots: { index: false, follow: false },
}

/**
 * /admin/** requires the ADMIN role, enforced against the database on
 * every request (spec Section 13). Every action under /admin re-checks
 * the role itself — the layout is UX, the action gate is the security
 * boundary.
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
  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-10 sm:px-6 lg:flex-row">
      <aside className="shrink-0 lg:w-48">
        <p className="mb-2 hidden px-3 text-small font-medium text-muted-foreground lg:block">
          Admin
        </p>
        <div className="lg:sticky lg:top-24">
          <AdminNav />
        </div>
      </aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
