import { requireUser } from "@/lib/rbac"

/**
 * /account/** requires a signed-in user. The proxy bounces tokenless
 * visitors earlier; this is the server-side wall that can't be bypassed
 * (spec Section 13).
 */
export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  await requireUser("/account")
  return <>{children}</>
}
