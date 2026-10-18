import type { Metadata } from "next"
import Link from "next/link"

import { RetryPayoutButton } from "@/components/admin/payouts/retry-button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import type { PayoutStatus } from "@prisma/client"

export const metadata: Metadata = { title: "Payouts — Admin" }
export const dynamic = "force-dynamic"

const TABS: (PayoutStatus | "ALL")[] = ["ALL", "PENDING", "PROCESSING", "PAID", "FAILED"]

const STATUS_STYLE: Record<PayoutStatus, string> = {
  PENDING: "bg-info/10 text-info",
  PROCESSING: "bg-info/10 text-info",
  PAID: "bg-success/10 text-success",
  FAILED: "bg-danger/10 text-danger",
}

/**
 * Admin payouts console (Step 15, D-084, spec 3.12 "Payouts
 * (approve/retry/export)" — the Step 13 deferred debt). No approval
 * gate by design (D-070): PENDING→PROCESSING is the provider's accept.
 * The operator lever is RETRY on FAILED; settle/remain flow through the
 * webhook and sweeps.
 */
export default async function AdminPayoutsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>
}) {
  const sp = await searchParams
  const status =
    typeof sp.status === "string" && (TABS as string[]).includes(sp.status)
      ? (sp.status as PayoutStatus | "ALL")
      : "ALL"

  const [payouts, counts] = await Promise.all([
    db.payout.findMany({
      where: status !== "ALL" ? { status } : {},
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        status: true,
        amountMinor: true,
        currency: true,
        provider: true,
        providerRef: true,
        reason: true,
        bankCode: true,
        accountNumberLast4: true,
        attempts: true,
        processedAt: true,
        createdAt: true,
        tailor: { select: { id: true, businessName: true, slug: true } },
      },
    }),
    db.payout.groupBy({ by: ["status"], _count: { _all: true }, _sum: { amountMinor: true } }),
  ])

  const countFor = (s: PayoutStatus | "ALL") =>
    s === "ALL"
      ? counts.reduce((sum, c) => sum + c._count._all, 0)
      : counts.find((c) => c.status === s)?._count._all ?? 0

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-h2">Payouts</h1>
          <p className="text-body text-muted-foreground">
            Withdrawals to tailor banks. FAILED payouts can be retried — the
            reservation is re-armed and re-driven to the provider.
          </p>
        </div>
        <Link
          href="/admin/export/payouts"
          prefetch={false}
          className="inline-flex items-center rounded-full border border-border px-4 py-2 text-small font-medium text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Export CSV
        </Link>
      </header>

      <div className="flex flex-wrap gap-2">
        {TABS.map((s) => {
          const active = status === s
          const row = s === "ALL" ? null : counts.find((c) => c.status === s)
          return (
            <Link
              key={s}
              href={`/admin/payouts${s === "ALL" ? "" : `?status=${s}`}`}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-small focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                active
                  ? "border-accent bg-accent text-accent-contrast"
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {s === "ALL" ? "All" : s.charAt(0) + s.slice(1).toLowerCase()}
              <span className="tnum font-semibold">{countFor(s)}</span>
              {row?._sum.amountMinor ? (
                <span className="tnum opacity-75">{formatMoney(row._sum.amountMinor)}</span>
              ) : null}
            </Link>
          )
        })}
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>{payouts.length} shown</CardTitle>
          <CardDescription>Newest first, max 50.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {payouts.length === 0 ? (
            <p className="py-6 text-center text-small text-muted-foreground">No payouts match.</p>
          ) : (
            payouts.map((p) => (
              <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="flex items-center gap-2 text-small font-medium text-foreground">
                    <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[p.status]}`}>
                      {p.status.charAt(0) + p.status.slice(1).toLowerCase()}
                    </span>
                    <Link
                      href={`/tailors/${p.tailor.slug}`}
                      className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {p.tailor.businessName}
                    </Link>
                    {p.reason ? <span className="text-muted-foreground">— {p.reason}</span> : null}
                  </p>
                  <p className="truncate text-small text-muted-foreground">
                    {p.providerRef ? `${p.providerRef} · ` : ""}
                    {p.bankCode ? `${p.bankCode} ••${p.accountNumberLast4 ?? "????"} · ` : ""}
                    {p.attempts} attempt{p.attempts === 1 ? "" : "s"} ·{" "}
                    {new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(p.createdAt)}
                    {p.processedAt
                      ? ` · processed ${new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(p.processedAt)}`
                      : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <p className="tnum text-small font-medium text-foreground">
                    {formatMoney(p.amountMinor, p.currency)}
                  </p>
                  {p.status === "FAILED" ? <RetryPayoutButton payoutId={p.id} /> : null}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}
