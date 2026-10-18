import type { Metadata } from "next"
import Link from "next/link"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import type { LedgerAccount } from "@/lib/types"

export const metadata: Metadata = { title: "Ledger — Admin" }
export const dynamic = "force-dynamic"

const ACCOUNTS: { key: LedgerAccount; blurb: string }[] = [
  { key: "CASH", blurb: "Settled at the provider — deposits in, refunds and transfers out" },
  { key: "ESCROW", blurb: "Held per order until release, refund or ruling" },
  { key: "PLATFORM_FEE", blurb: "Commission revenue (frozen per order at release)" },
  { key: "PROMO_EXPENSE", blurb: "Platform-funded coupon top-ups to tailors" },
  { key: "TAILOR_AVAILABLE", blurb: "Withdrawable earnings" },
  { key: "PAYOUTS", blurb: "Payout reservations in flight to banks" },
]

/** Debit-natured accounts display as ΣDR−ΣCR (asset convention). */
const DEBIT_NATURED: readonly LedgerAccount[] = ["PROMO_EXPENSE"]

/**
 * Escrow ledger console (Step 15, D-083, spec 3.12 "Orders and escrow
 * ledger" + "Escrow and payout reconciliation reports"): per-account
 * balances derived from the journal + a filterable entry browser. The
 * CSV export (D-085) honours the same filters.
 */
export default async function AdminLedgerPage({
  searchParams,
}: {
  searchParams: Promise<{ account?: string }>
}) {
  const sp = await searchParams
  const account =
    typeof sp.account === "string" && ACCOUNTS.some((a) => a.key === sp.account)
      ? (sp.account as LedgerAccount)
      : null

  const [balances, entries, totals] = await Promise.all([
    db.ledgerEntry.groupBy({
      by: ["account"],
      _sum: { debitMinor: true, creditMinor: true },
      _count: { _all: true },
    }),
    db.ledgerEntry.findMany({
      where: account ? { account } : {},
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        account: true,
        debitMinor: true,
        creditMinor: true,
        memo: true,
        createdAt: true,
        orderId: true,
        payoutId: true,
      },
    }),
    db.ledgerEntry.aggregate({ _sum: { debitMinor: true, creditMinor: true } }),
  ])

  const balanceOf = (a: LedgerAccount) => {
    const row = balances.find((b) => b.account === a)
    const credit = row?._sum.creditMinor ?? 0
    const debit = row?._sum.debitMinor ?? 0
    return DEBIT_NATURED.includes(a) ? debit - credit : credit - debit
  }

  const balanced = (totals._sum.debitMinor ?? 0) === (totals._sum.creditMinor ?? 0)

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-h2">Escrow ledger</h1>
          <p className="text-body text-muted-foreground">
            Append-only double-entry. Global invariant:{" "}
            <span className={balanced ? "text-success" : "text-danger"}>
              {balanced ? "balanced" : "OUT OF BALANCE"}
            </span>{" "}
            ({formatMoney(totals._sum.debitMinor ?? 0)} DR / {formatMoney(totals._sum.creditMinor ?? 0)} CR).
          </p>
        </div>
        <Link
          href={`/admin/export/ledger${account ? `?account=${account}` : ""}`}
          prefetch={false}
          className="inline-flex items-center rounded-full border border-border px-4 py-2 text-small font-medium text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Export CSV{account ? ` (${account})` : ""}
        </Link>
      </header>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {ACCOUNTS.map((a) => {
          const count = balances.find((b) => b.account === a.key)?._count._all ?? 0
          return (
            <Link key={a.key} href={`/admin/ledger?account=${a.key}`} className="group rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              <Card className={account === a.key ? "border-accent" : "group-hover:border-accent/50"}>
                <CardHeader className="pb-2">
                  <CardDescription className="font-mono text-xs">{a.key}</CardDescription>
                </CardHeader>
                <CardContent>
                  <p className="font-display text-h2 tabular-nums">{formatMoney(balanceOf(a.key))}</p>
                  <p className="text-small text-muted-foreground">{count} lines</p>
                  <p className="mt-1 text-small text-muted-foreground">{a.blurb}</p>
                </CardContent>
              </Card>
            </Link>
          )
        })}
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>
            {account ? `${account} entries` : "All entries"} — latest 100
          </CardTitle>
          <CardDescription>
            Newest first. {account ? (
              <Link href="/admin/ledger" className="text-accent-text underline-offset-4 hover:underline">
                Clear filter
              </Link>
            ) : (
              "Filter by an account card above."
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {entries.length === 0 ? (
            <p className="py-6 text-center text-small text-muted-foreground">No entries.</p>
          ) : (
            entries.map((e) => (
              <div key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-small">
                <p className="min-w-0 flex-1">
                  <span className="font-mono text-xs">{e.account}</span>{" "}
                  <span className="text-muted-foreground">{e.memo}</span>
                  {e.orderId ? (
                    <Link
                      href={`/admin/orders/${e.orderId}`}
                      className="ml-1 text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      order
                    </Link>
                  ) : null}
                  {e.payoutId ? <span className="ml-1 text-muted-foreground">· payout</span> : null}
                </p>
                <p className="tnum shrink-0 font-medium">
                  {e.debitMinor > 0 ? `DR ${formatMoney(e.debitMinor)}` : `CR ${formatMoney(e.creditMinor)}`}
                </p>
                <p className="w-32 shrink-0 text-right text-muted-foreground">
                  {new Intl.DateTimeFormat("en-NG", { dateStyle: "short", timeStyle: "short" }).format(e.createdAt)}
                </p>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}
