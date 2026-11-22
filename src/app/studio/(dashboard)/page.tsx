import type { Metadata } from "next"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { tailorAvailableMinor, tailorInFlightMinor } from "@/lib/ledger"
import { parseRejection } from "@/lib/kyc"
import { parsePerfState } from "@/lib/performance"
import { requireUser } from "@/lib/rbac"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Alert01Icon,
  ArrowDownToLineIcon,
  BadgeCheckIcon,
  Clock01Icon,
  Location01Icon,
  PiggyBankIcon,
  ScissorsIcon,
  StarIcon,
  StopWatchIcon,
} from "@hugeicons/core-free-icons"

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
 * Tailor studio overview. Real DB data only; status-aware banners point
 * DRAFT/REJECTED tailors back into the onboarding wizard and PENDING ones
 * to the wait state. The earnings card (Step 13) surfaces the ledger's
 * available number — the same primitive /studio/earnings renders with.
 */
export default async function StudioPage() {
  const user = await requireUser("/studio")

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: {
      id: true,
      businessName: true,
      status: true,
      address: true,
      serviceRadiusKm: true,
      maxConcurrentJobs: true,
      ratingAvg: true,
      ratingCount: true,
      responseMinutesAvg: true,
      onTimeRate: true,
      completionRate: true,
      disputeRate: true,
      perfState: true,
      verifiedAt: true,
      categoryIds: true,
      kyc: { select: { reason: true } },
      _count: {
        select: {
          listings: { where: { active: true } },
          portfolio: true,
          orders: true,
        },
      },
      orders: {
        where: { status: { in: ["REQUESTED", "QUOTED"] } },
        select: { id: true },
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
  const perf = parsePerfState(tailor.perfState)

  // Live workload split (Step 10): requests waiting on this tailor vs.
  // paid jobs moving through the pipeline.
  const waiting = tailor.orders.length
  const activeJobs = await db.order.count({
    where: {
      tailorId: tailor.id,
      status: { in: ["ACCEPTED", "PAID_ESCROW", "IN_PROGRESS", "READY_FOR_FITTING", "ADJUSTMENTS", "READY_FOR_DELIVERY", "DELIVERED"] },
    },
  })
  // Ledger-derived balances (Step 13) — live money numbers, not snapshots.
  const [availableMinor, inFlightMinor] = await Promise.all([
    tailorAvailableMinor(db, tailor.id),
    tailorInFlightMinor(db, tailor.id),
  ])

  // Request board (D-112): open briefs whose category matches the studio.
  const myCategories = Array.isArray(tailor.categoryIds) ? (tailor.categoryIds as string[]) : []
  const openBriefs =
    tailor.status === "ACTIVE" && myCategories.length > 0
      ? await db.customRequest.findMany({
          where: { status: "OPEN", expiresAt: { gt: new Date() } },
          select: { categoryId: true, customerId: true },
          take: 100,
        })
      : []
  const boardCount = openBriefs.filter(
    (brief) => brief.customerId !== user.id && myCategories.includes(brief.categoryId),
  ).length

  const stats = [
    { label: "Requests waiting", value: String(waiting), href: "/studio/orders" },
    { label: "Jobs in progress", value: String(activeJobs), href: "/studio/orders?f=active" },
    { label: "Open briefs to bid on", value: String(boardCount), href: "/studio/requests" },
    { label: "Active listings", value: String(tailor._count.listings), href: "/studio/listings" },
    { label: "Portfolio pieces", value: String(tailor._count.portfolio), href: null },
  ]

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-10 sm:px-6">
      {tailor.status === "PENDING_REVIEW" ? (
        <div className="flex items-start gap-3 rounded-md border border-warning/40 bg-warning/10 p-4" role="status">
          <HugeiconsIcon icon={Clock01Icon} className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
          <div className="text-small">
            <p className="font-semibold text-foreground">Application under review</p>
            <p className="text-muted-foreground">
              An admin is checking your documents — usually under 24 hours. Your
              studio goes live the moment you&apos;re approved.
            </p>
          </div>
        </div>
      ) : null}

      {tailor.status === "REJECTED" ? (
        <div
          className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-danger/40 bg-danger/10 p-4"
          role="alert"
        >
          <div className="flex items-start gap-3">
            <HugeiconsIcon icon={Alert01Icon} className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
            <div className="text-small">
              <p className="font-semibold text-foreground">Application rejected</p>
              <p className="text-muted-foreground">
                {parseRejection(tailor.kyc?.reason).note ||
                  "Update your application and submit it again."}
              </p>
            </div>
          </div>
          <Button asChild size="sm" variant="secondary">
            <Link href="/studio/onboarding">Fix &amp; resubmit</Link>
          </Button>
        </div>
      ) : null}

      {tailor.status === "ACTIVE" && perf.ladder === "WARNED" ? (
        <div
          className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-warning/40 bg-warning/10 p-4"
          role="alert"
        >
          <div className="flex items-start gap-3">
            <HugeiconsIcon icon={Alert01Icon} className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
            <div className="text-small">
              <p className="font-semibold text-foreground">Performance warning</p>
              <p className="text-muted-foreground">
                Your recent numbers are below the platform&apos;s thresholds
                {perf.violations?.length ? ` (${perf.violations.join("; ")})` : ""}. Improve
                them within the warning window or the studio is suspended from search.
              </p>
            </div>
          </div>
          <Button asChild size="sm" variant="secondary">
            <Link href="/studio/reviews">See the numbers</Link>
          </Button>
        </div>
      ) : null}

      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="font-display text-h2">{tailor.businessName}</h1>
          {tailor.verifiedAt ? (
            <Badge className="border-success/30 bg-success/10 text-success">
              <HugeiconsIcon icon={BadgeCheckIcon} aria-hidden="true" /> Verified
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
              <HugeiconsIcon icon={Location01Icon} className="size-3.5" aria-hidden="true" />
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
              <HugeiconsIcon icon={StarIcon} className="size-4 shrink-0 text-warning" aria-hidden="true" />
              <span className="tabular-nums">{tailor.ratingAvg.toFixed(1)}</span>
              <span className="text-muted-foreground">
                · {tailor.ratingCount} review{tailor.ratingCount === 1 ? "" : "s"}
              </span>
            </p>
            <p className="flex items-center gap-2 text-body">
              <HugeiconsIcon icon={StopWatchIcon} className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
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
                <HugeiconsIcon icon={ScissorsIcon} className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                On-time rate: <span className="tabular-nums">{Math.round(tailor.onTimeRate * 100)}%</span>
              </p>
            ) : null}
            {tailor.completionRate != null ? (
              <p className="flex items-center gap-2 text-body">
                <HugeiconsIcon icon={BadgeCheckIcon} className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                Completion: <span className="tabular-nums">{Math.round(tailor.completionRate * 100)}%</span>
              </p>
            ) : null}
            {tailor.disputeRate != null && tailor.disputeRate > 0 ? (
              <p className="flex items-center gap-2 text-body">
                <HugeiconsIcon icon={Alert01Icon} className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                Disputes: <span className="tabular-nums">{Math.round(tailor.disputeRate * 100)}%</span>
              </p>
            ) : null}
            <Link
              href="/studio/reviews"
              className="mt-1 inline-flex items-center gap-1.5 text-small font-medium text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Read &amp; reply to reviews
            </Link>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4">
            {stats.map((stat) =>
              stat.href ? (
                <Link
                  key={stat.label}
                  href={stat.href}
                  className="group rounded-lg border border-border bg-surface p-5 transition-colors duration-150 ease-out hover:border-accent/50 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <p className="font-display text-h3 tabular-nums group-hover:text-accent-text">{stat.value}</p>
                  <p className="text-small text-muted-foreground">{stat.label}</p>
                </Link>
              ) : (
                <Card key={stat.label}>
                  <CardContent className="flex flex-col gap-1 p-5">
                    <p className="font-display text-h3 tabular-nums">{stat.value}</p>
                    <p className="text-small text-muted-foreground">{stat.label}</p>
                  </CardContent>
                </Card>
              ),
            )}
          </div>

          {/* Earnings card (Step 13): the withdrawable number, straight
              from the ledger — the whole rail lives one click deeper. */}
          <Link
            href="/studio/earnings"
            className="group flex items-center justify-between gap-4 rounded-lg border border-border bg-surface p-5 transition-colors duration-150 ease-out hover:border-accent/50 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <span className="flex flex-col gap-1">
              <span className="flex items-center gap-1.5 text-small text-muted-foreground">
                <HugeiconsIcon icon={PiggyBankIcon} className="size-3.5" aria-hidden="true" /> Available balance
              </span>
              <span className="font-display text-h3 tabular-nums group-hover:text-accent-text">
                {formatMoney(availableMinor, "NGN")}
              </span>
              <span className="flex items-center gap-1.5 text-small text-muted-foreground">
                {inFlightMinor > 0 ? (
                  <>
                    <HugeiconsIcon icon={ArrowDownToLineIcon} className="size-3.5" aria-hidden="true" />
                    {formatMoney(inFlightMinor, "NGN")} on its way to your bank
                  </>
                ) : (
                  "Ready to withdraw"
                )}
              </span>
            </span>
            <span
              className="text-small font-medium text-accent-text underline-offset-4 group-hover:underline"
              aria-hidden="true"
            >
              Earnings →
            </span>
          </Link>
        </div>
      </div>

      <p className="text-small text-muted-foreground">
        Balances, payout requests and monthly statements live on the{" "}
        <Link
          href="/studio/earnings"
          className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          earnings page
        </Link>
        . Order requests, milestones and hand-overs live on the{" "}
        <Link
          href="/studio/orders"
          className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          orders board
        </Link>
        ; customer briefs you can bid on live on the{" "}
        <Link
          href="/studio/requests"
          className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          request board
        </Link>
        .
      </p>
    </div>
  )
}
