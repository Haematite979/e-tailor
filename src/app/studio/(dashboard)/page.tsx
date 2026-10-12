import type { Metadata } from "next"
import { BadgeCheckIcon, MapPinIcon, ScissorsIcon, StarIcon, TimerIcon } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/rbac"

export const metadata: Metadata = { title: "My studio" }

const STATUS_BADGE: Record<
  string,
  { label: string; className: string }
> = {
  ACTIVE: { label: "Active — visible in search", className: "bg-success/10 text-success border-success/30" },
  PENDING_REVIEW: { label: "Pending review", className: "bg-warning/10 text-warning border-warning/30" },
  DRAFT: { label: "Draft", className: "bg-surface-2 text-muted-foreground border-border" },
  SUSPENDED: { label: "Suspended", className: "bg-danger/10 text-danger border-danger/30" },
  REJECTED: { label: "Rejected", className: "bg-danger/10 text-danger border-danger/30" },
}

/**
 * Tailor studio overview (Step 4 shell) — real DB data only. Listings CRUD,
 * the order board, calendar and earnings arrive with Steps 5–13.
 */
export default async function StudioPage() {
  const user = await requireUser("/studio")

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: {
      businessName: true,
      status: true,
      address: true,
      serviceRadiusKm: true,
      maxConcurrentJobs: true,
      ratingAvg: true,
      ratingCount: true,
      responseMinutesAvg: true,
      onTimeRate: true,
      verifiedAt: true,
      _count: {
        select: {
          listings: { where: { active: true } },
          portfolio: true,
          orders: true,
        },
      },
    },
  })

  // The layout guarantees the TAILOR role; a role without a profile is a
  // data condition we surface honestly instead of crashing.
  if (!tailor) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-16 text-center sm:px-6">
        <h1 className="font-display text-h3">Studio not set up yet</h1>
        <p className="mt-2 text-body text-muted-foreground">
          Your account has the tailor role but no studio profile. Onboarding
          (next build step) will create it.
        </p>
      </div>
    )
  }

  const badge = STATUS_BADGE[tailor.status] ?? STATUS_BADGE.DRAFT

  const stats = [
    { label: "Active listings", value: String(tailor._count.listings) },
    { label: "Portfolio pieces", value: String(tailor._count.portfolio) },
    { label: "Jobs on record", value: String(tailor._count.orders) },
    { label: "Job capacity", value: String(tailor.maxConcurrentJobs) },
  ]

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-h2">{tailor.businessName}</h1>
          {tailor.verifiedAt ? (
            <Badge className="border-success/30 bg-success/10 text-success">
              <BadgeCheckIcon aria-hidden="true" /> Verified
            </Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${badge.className}`}
          >
            {badge.label}
          </span>
          {tailor.address ? (
            <span className="flex items-center gap-1.5 text-small text-muted-foreground">
              <MapPinIcon className="size-3.5" aria-hidden="true" />
              {tailor.address}
              {tailor.serviceRadiusKm ? ` · ${tailor.serviceRadiusKm}km radius` : ""}
            </span>
          ) : null}
        </div>
      </header>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Reputation</CardTitle>
            <CardDescription>How customers see you.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <p className="flex items-center gap-2 text-body">
              <StarIcon className="size-4 shrink-0 text-warning" aria-hidden="true" />
              <span className="tabular-nums">{tailor.ratingAvg.toFixed(1)}</span>
              <span className="text-muted-foreground">
                · {tailor.ratingCount} review{tailor.ratingCount === 1 ? "" : "s"}
              </span>
            </p>
            <p className="flex items-center gap-2 text-body">
              <TimerIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              {tailor.responseMinutesAvg != null ? (
                <>
                  Replies in about{" "}
                  <span className="tabular-nums">{tailor.responseMinutesAvg}</span> min
                </>
              ) : (
                "No response data yet"
              )}
            </p>
            {tailor.onTimeRate != null ? (
              <p className="flex items-center gap-2 text-body">
                <ScissorsIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                On-time rate: <span className="tabular-nums">{Math.round(tailor.onTimeRate * 100)}%</span>
              </p>
            ) : null}
          </CardContent>
        </Card>

        <div className="grid grid-cols-2 gap-4">
          {stats.map((stat) => (
            <Card key={stat.label}>
              <CardContent className="flex flex-col gap-1 p-5">
                <p className="font-display text-h3 tabular-nums">{stat.value}</p>
                <p className="text-small text-muted-foreground">{stat.label}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      <p className="text-small text-muted-foreground">
        Listings, the order board, calendar, earnings and reviews get their own
        pages in the next build steps.
      </p>
    </div>
  )
}
