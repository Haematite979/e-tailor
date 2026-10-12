import { requireUser } from "@/lib/rbac"

/**
 * /studio/** requires a signed-in user (tailors AND future tailors — the
 * onboarding wizard under /studio/onboarding is how customers become
 * tailors). Role-specific gating happens one level deeper.
 */
export default async function StudioLayout({ children }: { children: React.ReactNode }) {
  await requireUser("/studio")
  return <>{children}</>
}
