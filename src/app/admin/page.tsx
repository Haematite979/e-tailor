import type { Metadata } from "next"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"

export const metadata: Metadata = { title: "Admin console" }

/**
 * Admin overview (Step 4 shell) — real counts from the database. The
 * verification queue, disputes console, payouts and audit log get their own
 * routes in Steps 5, 14 and 15.
 */
export default async function AdminPage() {
  const [users, tailorsByStatus, activeListings, orders, coupons, pendingKyc] =
    await Promise.all([
      db.user.count(),
      db.tailorProfile.groupBy({ by: ["status"], _count: { _all: true } }),
      db.listing.count({ where: { active: true } }),
      db.order.count(),
      db.coupon.count(),
      db.kycSubmission.count({ where: { status: "PENDING" } }),
    ])

  const statusCount = (status: string) =>
    tailorsByStatus.find((t) => t.status === status)?._count._all ?? 0

  const stats = [
    { label: "Users", value: users, hint: "All accounts" },
    { label: "Active tailors", value: statusCount("ACTIVE"), hint: "Visible in search" },
    { label: "Pending review", value: statusCount("PENDING_REVIEW"), hint: "Verification queue" },
    { label: "KYC awaiting review", value: pendingKyc, hint: "ID + selfie checks" },
    { label: "Active listings", value: activeListings, hint: "Services bookable" },
    { label: "Orders", value: orders, hint: "All-time" },
    { label: "Coupons", value: coupons, hint: "Platform-funded" },
    { label: "Suspended", value: statusCount("SUSPENDED"), hint: "Action taken" },
  ]

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Admin console</h1>
        <p className="text-body text-muted-foreground">
          Platform health at a glance. Every number here is live from the
          database.
        </p>
      </header>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {stats.map((stat) => (
          <Card key={stat.label}>
            <CardHeader className="pb-2">
              <CardDescription>{stat.label}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="font-display text-h1 tabular-nums">{stat.value}</p>
              <p className="text-small text-muted-foreground">{stat.hint}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <p className="text-small text-muted-foreground">
        The tailor verification queue, listings moderation, escrow ledger,
        disputes, payouts, coupons and the audit log get their own pages in
        the coming build steps.
      </p>
    </div>
  )
}
