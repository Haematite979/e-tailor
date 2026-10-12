/**
 * RBAC helpers (Step 4).
 *
 * The session token identifies the user; the DATABASE is the source of truth
 * for roles (Section 13: server-side authorization on every route/action).
 * Role grants/revocations apply immediately — no stale JWT claims.
 */
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { getServerSession } from "next-auth"

import { authOptions } from "@/lib/auth"
import { db } from "@/lib/db"
import type { Role } from "@/lib/types"

export const ACTIVE_ROLE_COOKIE = "active_role"

/** Header/dropdown view of the signed-in user (one small DB read). */
export type SessionUser = {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  roles: Role[]
  tailorStatus: "DRAFT" | "PENDING_REVIEW" | "ACTIVE" | "SUSPENDED" | "REJECTED" | null
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const session = await getServerSession(authOptions)
  const id = session?.user?.id
  if (!id) return null

  const user = await db.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      roles: true,
      tailor: { select: { status: true } },
    },
  })
  // Deleted user with a live token → treat as signed out.
  if (!user) return null
  return {
    ...user,
    roles: (user.roles as Role[]) ?? [],
    tailorStatus: user.tailor?.status ?? null,
  }
}

export function hasRole(user: SessionUser, role: Role): boolean {
  return user.roles.includes(role)
}

export type GuardResult =
  | { ok: true; user: SessionUser }
  | { ok: false; reason: "unauthenticated" }
  | { ok: false; reason: "forbidden"; user: SessionUser }

/** Coarse role gate for area layouts. `path` is used for the sign-in bounce. */
export async function guardRole(role: Role, path: string): Promise<GuardResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, reason: "unauthenticated" }
  if (!hasRole(user, role)) return { ok: false, reason: "forbidden", user }
  return { ok: true, user }
}

/** Require any signed-in user; bounces to /signin with a callback URL. */
export async function requireUser(path: string): Promise<SessionUser> {
  const user = await getCurrentUser()
  if (!user) redirect(`/signin?callbackUrl=${encodeURIComponent(path)}`)
  return user
}

/** Where each role's "home" area lives. */
export function roleHome(role: Role): string {
  switch (role) {
    case "ADMIN":
      return "/admin"
    case "TAILOR":
      return "/studio"
    default:
      return "/account"
  }
}

/**
 * The header "viewing as" role (spec 3.1 role switch). The cookie stores the
 * explicit choice; anything invalid (or absent) falls back to the user's
 * first role in marketplace-first order.
 */
export async function getActiveRole(user: SessionUser): Promise<Role> {
  const store = await cookies()
  const pref = store.get(ACTIVE_ROLE_COOKIE)?.value
  if (pref && (["CUSTOMER", "TAILOR", "ADMIN"] as const).includes(pref as Role)) {
    if (hasRole(user, pref as Role)) return pref as Role
  }
  const order: Role[] = ["CUSTOMER", "TAILOR", "ADMIN"]
  return order.find((r) => hasRole(user, r)) ?? "CUSTOMER"
}

/** Open-redirect-safe internal path (must start with "/" and not "//"). */
export function safeNextPath(value: string | null | undefined, fallback: string): string {
  if (value && value.startsWith("/") && !value.startsWith("//")) return value
  return fallback
}
