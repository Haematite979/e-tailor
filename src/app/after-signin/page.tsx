import { redirect } from "next/navigation"

import { getActiveRole, getCurrentUser, roleHome, safeNextPath } from "@/lib/rbac"

/**
 * Post-sign-in bounce (Step 4): without a callback URL, land the user in the
 * area matching their active role — customers in /account, tailors in
 * /studio, admins in /admin.
 */
export default async function AfterSignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>
}) {
  const params = await searchParams
  const requested = safeNextPath(params.next, "")

  const user = await getCurrentUser()
  if (!user) redirect("/signin")

  redirect(requested || roleHome(await getActiveRole(user)))
}
