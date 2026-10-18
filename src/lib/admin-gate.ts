/**
 * Shared admin action gate (Step 15). The /admin layout is UX; every
 * action re-checks the ADMIN role against the database here — the same
 * discipline admin-kyc and admin-disputes follow (spec Section 13).
 */
import { getCurrentUser, hasRole } from "@/lib/rbac"

export type AdminGate = { ok: true; userId: string } | { ok: false; error: string }

export async function requireAdminGate(): Promise<AdminGate> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }
  if (!hasRole(user, "ADMIN")) return { ok: false, error: "Admins only." }
  return { ok: true, userId: user.id }
}
