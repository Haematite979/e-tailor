import type { Metadata } from "next"
import Link from "next/link"

import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { loadAdminSnapshot } from "@/lib/admin-stats"
import { formatMoney } from "@/lib/format"
import { ORDER_STATUS_LABELS } from "@/lib/order-status"
import type { OrderStatus } from "@prisma/client"

export const metadata: Metadata = { title: "Admin console" }
export const dynamic = "force-dynamic"

/** Naira, compact (₦1.2m) for chart axis labels. */
function moneyCompact(minor: number): string {
  const naira = minor / 100
  if (naira >= 1_000_000) return `₦${(naira / 1_000_000).toFixed(1)}m`
  if (naira >= 1_000) return `₦${Math.round(naira / 1_000)}k`
  return `₦${Math.round(naira)}`
}

// Deterministic month labels — toLocaleDateString("en-NG") renders
// differently across Node and browser ICU builds, which flips the SVG
// <title> text between the server HTML and the hydrated tree.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const
function weekLabel(d: Date): string {
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

/**
 * Admin home (Step 15, D-079): GMV, take rate, escrow and payout health
 * from ledger truth; a server-rendered 12-week GMV bar (inline SVG, no
 * animation — admin surfaces stay still, spec 3.13). The count cards
 * route into their consoles.
 */
export default async function AdminPage() {
  const snap = await loadAdminSnapshot()

  const stats = [
    {
      label: "GMV (paid into escrow)",
      value: formatMoney(snap.gmvMinor),
      hint: `${snap.paidOrderCount} orders with a successful deposit`,
    },
    {
      label: "Realized platform fees",
      value: formatMoney(snap.feesMinor),
      hint:
        snap.takeRate !== null
          ? `${(snap.takeRate * 100).toFixed(1)}% take rate on GMV`
          : "No completed volume yet",
    },
    {
      label: "Escrow held",
      value: formatMoney(snap.escrowHeldMinor),
      hint: "Frozen for in-work orders and disputes",
    },
    {
      label: "Payable to tailors",
      value: formatMoney(snap.tailorPayableMinor),
      hint: "Available balances, withdrawable",
    },
    {
      label: "Promo spend",
      value: formatMoney(snap.promoSpendMinor),
      hint: "Platform-funded coupon top-ups",
    },
    {
      label: "Payouts in flight",
      value: formatMoney(snap.payouts.pendingMinor + snap.payouts.processingMinor),
      hint: `${snap.payouts.pending} pending · ${snap.payouts.processing} processing${
        snap.payouts.failed > 0 ? ` · ${snap.payouts.failed} FAILED` : ""
      }`,
      danger: snap.payouts.failed > 0,
    },
  ]

  const counts: { label: string; value: number; hint: string; href: string }[] = [
    { label: "Active disputes", value: snap.disputes.active, hint: "Escrow frozen", href: "/admin/disputes" },
    { label: "KYC awaiting review", value: snap.pendingKyc, hint: "ID + selfie checks", href: "/admin/kyc" },
    { label: "New tailors (30d)", value: snap.newTailors, hint: `${snap.activeTailors} active total`, href: "/admin/tailors" },
    { label: "Users", value: snap.users, hint: "All accounts", href: "/admin/tailors" },
    { label: "Active listings", value: snap.activeListings, hint: `${snap.inactiveListings} deactivated`, href: "/admin/listings" },
    { label: "Coupons", value: snap.coupons, hint: "All codes", href: "/admin/coupons" },
  ]

  // 12-week bar chart geometry (SVG, no client JS).
  const max = Math.max(...snap.weeks.map((w) => w.gmvMinor), 1)
  const barW = 100 / (snap.weeks.length * 1.6)
  const gapW = barW * 0.6

  const statusStrip: { status: OrderStatus; count: number }[] = (
    [
      "PAID_ESCROW",
      "IN_PROGRESS",
      "READY_FOR_FITTING",
      "ADJUSTMENTS",
      "READY_FOR_DELIVERY",
      "DELIVERED",
      "DISPUTED",
      "COMPLETED",
      "REFUNDED",
      "CANCELLED",
    ] as OrderStatus[]
  ).map((status) => ({ status, count: snap.ordersByStatus[status] ?? 0 }))

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Admin console</h1>
        <p className="text-body text-muted-foreground">
          Platform health from the ledger — every number is live and
          reconciles to the journal.
        </p>
      </header>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {stats.map((stat) => (
          <Card key={stat.label}>
            <CardHeader className="pb-2">
              <CardDescription>{stat.label}</CardDescription>
            </CardHeader>
            <CardContent>
              <p className="font-display text-h1 tabular-nums">{stat.value}</p>
              <p className={`text-small ${stat.danger ? "text-danger" : "text-muted-foreground"}`}>
                {stat.hint}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>GMV — last 12 weeks</CardTitle>
          <CardDescription>
            Orders paid into escrow per week, Monday-aligned. Peak {moneyCompact(max)}.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <svg
            viewBox="0 0 100 42"
            className="h-40 w-full"
            preserveAspectRatio="none"
            role="img"
            aria-label={`Weekly GMV bar chart, last 12 weeks, peaking at ${moneyCompact(max)}`}
          >
            {snap.weeks.map((week, i) => {
              const h = Math.max((week.gmvMinor / max) * 34, week.gmvMinor > 0 ? 1.2 : 0.4)
              return (
                <rect
                  key={week.start.toISOString()}
                  x={i * (barW + gapW)}
                  y={38 - h}
                  width={barW}
                  height={h}
                  rx={0.8}
                  className={week.gmvMinor > 0 ? "fill-accent" : "fill-border"}
                  /* Bars are pure graphics (aria-label on <rect> is
                     prohibited — Step 16 a11y); the per-week numbers live
                     in the visually hidden list below, which also avoids
                     the React 19 SVG <title> hydration mismatch (D-079). */
                  aria-hidden="true"
                />
              )
            })}
            <line x1="0" y1="38.5" x2="100" y2="38.5" className="stroke-border" strokeWidth="0.4" aria-hidden="true" />
          </svg>
          {/* Per-week data as text — screen-reader complete, no SVG
              semantics, hydration-safe. */}
          <ul className="sr-only" aria-label="Weekly GMV values">
            {snap.weeks.map((week) => (
              <li key={week.start.toISOString()}>
                {weekLabel(week.start)} — {moneyCompact(week.gmvMinor)}
              </li>
            ))}
          </ul>
          <div className="mt-1 flex justify-between text-small text-muted-foreground">
            <span>{weekLabel(snap.weeks[0].start)}</span>
            <span>now</span>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {counts.map((c) => (
          <Link key={c.label} href={c.href} className="group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded-lg">
            <Card className="transition-colors group-hover:border-accent/50">
              <CardHeader className="pb-2">
                <CardDescription>{c.label}</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="font-display text-h1 tabular-nums">{c.value}</p>
                <p className="text-small text-muted-foreground">{c.hint}</p>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Orders by status</CardTitle>
          <CardDescription>All-time; the disputes and orders consoles act on these.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {statusStrip.map((s) => (
            <Link
              key={s.status}
              href={`/admin/orders?status=${s.status}`}
              className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded-full"
            >
              <Badge variant="outline" className="gap-1.5 px-3 py-1">
                {ORDER_STATUS_LABELS[s.status]}
                <span className="tnum font-semibold">{s.count}</span>
              </Badge>
            </Link>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
