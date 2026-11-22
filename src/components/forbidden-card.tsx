import Link from "next/link"
import { Button } from "@/components/ui/button"
import { HugeiconsIcon } from "@hugeicons/react"
import { ShieldAlertIcon } from "@hugeicons/core-free-icons"

/**
 * Rendered by area layouts when a signed-in user lacks the required role
 * (Step 4). Calm, plain language (Section 11), no fake blame.
 */
export function ForbiddenCard({
  area,
  homeHref = "/account",
  homeLabel = "Back to my account",
}: {
  area: string
  homeHref?: string
  homeLabel?: string
}) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 rounded-lg border border-border bg-surface p-8 text-center shadow-sm">
      <HugeiconsIcon icon={ShieldAlertIcon} className="size-10 text-warning" aria-hidden="true" />
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-h3">No access to {area}</h1>
        <p className="text-body text-muted-foreground">
          Your account doesn&apos;t have the role this area needs. If you think
          that&apos;s a mistake, ask the platform admin to update your roles.
        </p>
      </div>
      <Button asChild>
        <Link href={homeHref}>{homeLabel}</Link>
      </Button>
    </div>
  )
}
