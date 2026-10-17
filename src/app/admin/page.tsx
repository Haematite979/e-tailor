import type { Metadata } from "next"
import Link from "next/link"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"

export const metadata: Metadata = { title: "Admin console" }

/**
 * Admin overview (Step 4 shell) — real counts from the database. The
 * verification queue (Step 5) and disputes console (Step 14) have their
 * own routes; payouts and the audit log land in Step 15.
 */
export default async function AdminPage() {
  const [users, tailorsByStatus, activeListings, orders, coupons, pendingKyc, activeDisputes] =
    await Promise.all([
      db.user.count(),
      db.tailorProfile.groupBy({ by: ["status"], _count: { _all: true } }),
      db.listing.count({ where: { active: true } }),
      db.order.count(),
      db.coupon.count(),
      db.kycSubmission.count({ where: { status: "PENDING" } }),
      db.dispute.count({ where: { status: { in: ["OPEN", "TAILOR_RESPONDED", "UNDER_REVIEW"] } } }),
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
    { label: "Active disputes", value: activeDisputes, hint: "Escrow frozen" },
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

      <div className="flex flex-wrap gap-2">
        <Link
          href="/admin/kyc"
          className="inline-flex items-center rounded-full border border-border px-4 py-2 text-small font-medium text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Verification queue
        </Link>
        <Link
          href="/admin/disputes"
          className="inline-flex items-center rounded-full border border-border px-4 py-2 text-small font-medium text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Disputes console{activeDisputes > 0 ? ` (${activeDisputes})` : ""}
        </Link>
      </div>

      <p className="text-small text-muted-foreground">
        Listings moderation, the escrow ledger, payouts, coupons and the audit
        log get their own pages in the coming build steps.
      </p>
    </div>
  )
}
