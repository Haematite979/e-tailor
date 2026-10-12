"use server"

/**
 * Auth server actions (Step 4): the header role switch. Sign-out uses
 * next-auth's client helper (v4 has no server-action signOut) and lives in
 * the header client components directly.
 */
import { cookies } from "next/headers"
import { redirect } from "next/navigation"

import {
  ACTIVE_ROLE_COOKIE,
  getCurrentUser,
  roleHome,
  safeNextPath,
} from "@/lib/rbac"
import type { Role } from "@/lib/types"

const ROLES: Role[] = ["CUSTOMER", "TAILOR", "ADMIN"]

/**
 * Switch the header "viewing as" role (spec 3.1). The requested role is
 * validated against the user's DB roles — a forged form value is ignored.
 */
export async function switchRoleAction(formData: FormData): Promise<void> {
  const user = await getCurrentUser()
  if (!user) redirect("/signin")

  const role = String(formData.get("role") ?? "") as Role
  const next = safeNextPath(formData.get("next") as string | null, roleHome(role))

  if (!ROLES.includes(role) || !user.roles.includes(role)) {
    redirect(next) // invalid or not-held role: no-op switch, safe landing
  }

  const store = await cookies()
  store.set(ACTIVE_ROLE_COOKIE, role, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  })
  redirect(next)
}
