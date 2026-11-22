import type { Metadata } from "next"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { NG_BANKS, bankName } from "@/lib/banks"
import { formatMoney } from "@/lib/format"
import {
  tailorAvailableMinor,
  tailorInFlightMinor,
  tailorLifetimeEarnedMinor,
  tailorPendingEscrowMinor,
} from "@/lib/ledger"
import { payoutKnobs } from "@/lib/payouts"
import { requireUser } from "@/lib/rbac"
import {
  buildStatement,
  formatStatementMonth,
  nextStatementMonth,
  parseStatementMonth,
  prevStatementMonth,
} from "@/lib/statement"
import { BankUpdateForm, RequestPayoutForm } from "@/components/studio/earnings/request-payout-form"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  ArrowDownToLineIcon,
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  Clock01Icon,
  Download04Icon,
  LandmarkIcon,
  PiggyBankIcon,
} from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Earnings" }

const STATUS_STYLE: Record<string, string> = {
  PAID: "border-success/30 bg-success/10 text-success",
  PROCESSING: "border-info/30 bg-info/10 text-info",
  PENDING: "border-warning/30 bg-warning/10 text-warning",
  FAILED: "border-danger/30 bg-danger/10 text-danger",
}

const NGN = "NGN"

/**
 * /studio/earnings — balance, payouts, statements (spec 3.1/3.6).
 * Every number is derived from the ledger through the attribution
 * helpers — the same primitives reconciliation uses, so the page can
 * never disagree with the books.
 */
export default async function EarningsPage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string }>
}) {
  const user = await requireUser("/studio/earnings")
  const { m } = await searchParams

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: {
      id: true,
      businessName: true,
      bank: { select: { bankCode: true, accountNumberLast4: true, providerRecipientCode: true } },
    },
  })

  if (!tailor) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-16 text-center sm:px-6">
        <h1 className="font-display text-h3">Studio not set up yet</h1>
        <p className="mt-2 text-body text-muted-foreground">
          Your account has the tailor role but no studio profile.{" "}
          <Link href="/studio/onboarding" className="font-medium text-accent-text underline-offset-4 hover:underline">
            Finish onboarding
          </Link>{" "}
          to start earning.
        </p>
      </div>
    )
  }

  const knobs = payoutKnobs()

  // Balances from the ledger (D-065) + in-flight payout rows for context.
  const [available, inFlight, pendingEscrow, lifetime, payouts, payoutCountForBank, chartLines, stmt] =
    await Promise.all([
      tailorAvailableMinor(db, tailor.id),
      tailorInFlightMinor(db, tailor.id),
      tailorPendingEscrowMinor(db, tailor.id),
      tailorLifetimeEarnedMinor(db, tailor.id),
      db.payout.findMany({
        where: { tailorId: tailor.id },
        orderBy: { createdAt: "desc" },
        take: 15,
        select: {
          id: true,
          amountMinor: true,
          status: true,
          reason: true,
          attempts: true,
          bankCode: true,
          accountNumberLast4: true,
          providerRef: true,
          createdAt: true,
          processedAt: true,
        },
      }),
      tailor.bank
        ? db.payout.count({
            where: {
              tailorId: tailor.id,
              bankCode: tailor.bank.bankCode,
              accountNumberLast4: tailor.bank.accountNumberLast4,
            },
          })
        : Promise.resolve(0),
      db.ledgerEntry.findMany({
        where: {
          account: "TAILOR_AVAILABLE",
          creditMinor: { gt: 0 },
          order: { tailorId: tailor.id },
          createdAt: { gte: new Date(Date.now() - 183 * 24 * 3_600_000) },
        },
        select: { createdAt: true, creditMinor: true },
      }),
      (async () => {
        const month = parseStatementMonth(m)
        if (!month) return null
        return buildStatement(db, tailor.id, month.year, month.month)
      })(),
    ])

  // Six month buckets (UTC, matching the statement month discipline).
  const now = new Date()
  const buckets: { label: string; year: number; month: number; minor: number }[] = []
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    buckets.push({
      label: d.toLocaleDateString("en-NG", { month: "short", timeZone: "UTC" }),
      year: d.getUTCFullYear(),
      month: d.getUTCMonth(),
      minor: 0,
    })
  }
  for (const line of chartLines) {
    const idx = buckets.findIndex(
      (b) =>
        b.year === line.createdAt.getUTCFullYear() && b.month === line.createdAt.getUTCMonth(),
    )
    if (idx >= 0) buckets[idx].minor += line.creditMinor
  }
  const chartMax = Math.max(1, ...buckets.map((b) => b.minor))

  const month = parseStatementMonth(m)
  const statement = stmt ?? (month ? null : null)
  const holdToConfirm = tailor.bank !== null && payoutCountForBank === 0

  const cards = [
    {
      label: "Available now",
      value: formatMoney(available, NGN),
      hint: "Ready to withdraw",
      icon: PiggyBankIcon,
    },
    {
      label: "On its way",
      value: formatMoney(inFlight, NGN),
      hint: inFlight > 0 ? "Settling at your bank" : "No payout in flight",
      icon: ArrowDownToLineIcon,
    },
    {
      label: "In escrow",
      value: formatMoney(pendingEscrow, NGN),
      hint: "Held until delivery is confirmed",
      icon: Clock01Icon,
    },
    {
      label: "Lifetime earned",
      value: formatMoney(lifetime, NGN),
      hint: "After platform fees",
      icon: LandmarkIcon,
    },
  ]

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Earnings</h1>
        <p className="text-body text-muted-foreground">
          Your money, from escrow release to bank transfer.
        </p>
      </header>

      {/* Balances */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {cards.map((c) => (
          <Card key={c.label}>
            <CardContent className="flex flex-col gap-1 p-5">
              <span className="flex items-center gap-1.5 text-small text-muted-foreground">
                <HugeiconsIcon icon={c.icon} className="size-3.5" aria-hidden="true" />
                {c.label}
              </span>
              <p className="font-display text-h3 tabular-nums">{c.value}</p>
              <p className="text-small text-muted-foreground">{c.hint}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Request payout */}
      <Card>
        <CardHeader>
          <CardTitle>Request a payout</CardTitle>
          <CardDescription>
            {tailor.bank
              ? `Paid to ${bankName(tailor.bank.bankCode)} ····${tailor.bank.accountNumberLast4}. Transfers usually land within minutes to a few hours.`
              : "Add a payout bank account to withdraw your earnings."}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {tailor.bank ? (
            <>
              <RequestPayoutForm
                availableMinor={available}
                minMinor={knobs.minMinor}
                currency={NGN}
                holdToConfirm={holdToConfirm}
              />
              <BankUpdateForm
                currentBank={bankName(tailor.bank.bankCode)}
                currentLast4={tailor.bank.accountNumberLast4}
                banks={NG_BANKS}
              />
            </>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-small text-muted-foreground">
                {NG_BANKS.length} Nigerian banks supported. Your account is verified with the
                payment provider and only the last 4 digits are stored.
              </p>
              <BankUpdateForm
                currentBank="No bank on file"
                currentLast4={null}
                banks={NG_BANKS}
                addLabel
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Monthly earnings chart — pure CSS, no entry animation (spec 9) */}
      <Card>
        <CardHeader>
          <CardTitle>Net earnings</CardTitle>
          <CardDescription>Last 6 months, after platform fees.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex h-40 items-end gap-2 sm:gap-4" role="img" aria-label="Bar chart of net earnings for the last 6 months">
            {buckets.map((b, i) => (
              <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-1.5">
                <span className="text-xs tabular-nums text-muted-foreground">
                  {b.minor > 0 ? formatMoney(b.minor, NGN) : "—"}
                </span>
                <div
                  className="w-full max-w-16 rounded-t-sm bg-accent"
                  style={{ height: `${Math.max(b.minor > 0 ? 4 : 1, Math.round((b.minor / chartMax) * 100))}%` }}
                  title={`${b.label}: ${formatMoney(b.minor, NGN)}`}
                />
                <span className="text-xs text-muted-foreground">{b.label}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Payout history */}
      <Card>
        <CardHeader>
          <CardTitle>Payout history</CardTitle>
          <CardDescription>Your last {payouts.length || ""} withdrawal{payouts.length === 1 ? "" : "s"}.</CardDescription>
        </CardHeader>
        <CardContent>
          {payouts.length === 0 ? (
            <p className="text-small text-muted-foreground">
              No payouts yet — request one above once your balance passes{" "}
              {formatMoney(knobs.minMinor, NGN)}.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {payouts.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="flex flex-col">
                    <span className="font-medium tabular-nums">{formatMoney(p.amountMinor, NGN)}</span>
                    <span className="text-small text-muted-foreground">
                      {bankName(p.bankCode ?? "")} ····{p.accountNumberLast4 ?? "????"} ·{" "}
                      {p.reason ?? "payout"}
                    </span>
                    <span className="text-small text-muted-foreground">
                      {p.createdAt.toLocaleDateString("en-NG", { dateStyle: "medium" })}
                      {p.processedAt ? ` · processed ${p.processedAt.toLocaleDateString("en-NG", { dateStyle: "medium" })}` : ""}
                      {p.attempts > 1 ? ` · ${p.attempts} attempts` : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {p.status === "PROCESSING" ? (
                      <span className="text-small text-muted-foreground">settles at your bank</span>
                    ) : null}
                    <Badge className={STATUS_STYLE[p.status] ?? ""}>{p.status}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Monthly statement */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <HugeiconsIcon icon={CalendarDaysIcon} className="size-4 text-muted-foreground" aria-hidden="true" />
                Statement
              </CardTitle>
              <CardDescription>
                {statement ? formatStatementMonth(statement.year, statement.month) : "Pick a month"}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              {statement ? (
                <>
                  {prevStatementMonth(statement.year, statement.month) ? (
                    <Button asChild variant="secondary" size="sm" className="size-9 px-0" aria-label="Previous month">
                      <Link href={`/studio/earnings?m=${prevStatementMonth(statement.year, statement.month)}`}>
                        <HugeiconsIcon icon={ChevronLeftIcon} className="size-4" aria-hidden="true" />
                      </Link>
                    </Button>
                  ) : null}
                  {nextStatementMonth(statement.year, statement.month) ? (
                    <Button asChild variant="secondary" size="sm" className="size-9 px-0" aria-label="Next month">
                      <Link href={`/studio/earnings?m=${nextStatementMonth(statement.year, statement.month)}`}>
                        <HugeiconsIcon icon={ChevronRightIcon} className="size-4" aria-hidden="true" />
                      </Link>
                    </Button>
                  ) : null}
                  <Button asChild variant="secondary" size="sm">
                    <Link href={`/studio/earnings/statement/${statement.year}-${String(statement.month).padStart(2, "0")}`}>
                      <HugeiconsIcon icon={Download04Icon} className="size-4" aria-hidden="true" /> CSV
                    </Link>
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {!month ? (
            <p className="text-small text-muted-foreground">
              That month isn&apos;t available — statements start January 2026.
            </p>
          ) : !statement || statement.lines.length === 0 ? (
            <p className="text-small text-muted-foreground">No activity this month.</p>
          ) : (
            <>
              <ul className="flex flex-col divide-y divide-border">
                {statement.lines.map((line, i) =>
                  line.kind === "earning" ? (
                    <li key={i} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="flex flex-col">
                        <span className="text-small font-medium">Order {line.orderNumber} released</span>
                        <span className="text-small text-muted-foreground">
                          {line.at.toLocaleDateString("en-NG", { dateStyle: "medium" })} · fee{" "}
                          {formatMoney(line.feeMinor, line.currency)}
                        </span>
                      </div>
                      <span className="tabular-nums text-small font-medium text-success">
                        +{formatMoney(line.netMinor, line.currency)}
                      </span>
                    </li>
                  ) : (
                    <li key={i} className="flex items-center justify-between gap-2 py-2.5">
                      <div className="flex flex-col">
                        <span className="text-small font-medium">
                          Payout · {bankName(line.bank)} ····{line.last4 ?? "????"}
                        </span>
                        <span className="text-small text-muted-foreground">
                          {line.at.toLocaleDateString("en-NG", { dateStyle: "medium" })} ·{" "}
                          {line.status.toLowerCase()}
                        </span>
                      </div>
                      <span className="tabular-nums text-small font-medium text-muted-foreground">
                        −{formatMoney(line.amountMinor, NGN)}
                      </span>
                    </li>
                  ),
                )}
              </ul>
              <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-border pt-4 text-small">
                <div>
                  <dt className="text-muted-foreground">Earned (net)</dt>
                  <dd className="font-medium tabular-nums">{formatMoney(statement.earnedNetMinor, NGN)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Platform fees</dt>
                  <dd className="font-medium tabular-nums">{formatMoney(statement.feesMinor, NGN)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Paid out</dt>
                  <dd className="font-medium tabular-nums">{formatMoney(statement.paidOutMinor, NGN)}</dd>
                </div>
              </dl>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
