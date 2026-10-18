import type { Metadata } from "next"

import { requireUser } from "@/lib/rbac"

/* Private surface — never indexed (spec Section 15, belt-and-braces with
   robots.txt). */
export const metadata: Metadata = { robots: { index: false, follow: false } }

/**
 * /account/** requires a signed-in user. The proxy bounces tokenless
 * visitors earlier; this is the server-side wall that can't be bypassed
 * (spec Section 13).
 */
export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  await requireUser("/account")
  return <>{children}</>
}
