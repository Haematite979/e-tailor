import type { Metadata } from "next"

import { requireUser } from "@/lib/rbac"

/* Private surface — never indexed (spec Section 15, belt-and-braces with
   robots.txt). */
export const metadata: Metadata = { robots: { index: false, follow: false } }

/**
 * /studio/** requires a signed-in user (tailors AND future tailors — the
 * onboarding wizard under /studio/onboarding is how customers become
 * tailors). Role-specific gating happens one level deeper.
 */
export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  await requireUser("/studio")
  return <>{children}</>
}
