import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { db } from "@/lib/db"
import { bankName } from "@/lib/banks"
import { formatMoney } from "@/lib/format"
import { isDevPayouts } from "@/lib/payouts"

import { DevPayoutForm } from "./form"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft02Icon, BanknoteIcon, FlaskConicalIcon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Dev payout simulator" }

const STATUS_STYLE: Record<string, string> = {
  PROCESSING: "border-info/30 bg-info/10 text-info",
  PENDING: "border-warning/30 bg-warning/10 text-warning",
  FAILED: "border-danger/30 bg-danger/10 text-danger",
  PAID: "border-success/30 bg-success/10 text-success",
}

/**
 * /dev/payout — LOCAL SIMULATOR, development only (Step 13).
 *
 * Stands in for Paystack's transfer settlement when no keys are
 * configured, exactly like /dev/pay stands in for hosted checkout. The
 * buttons POST a signed transfer.success / transfer.failed webhook to
 * the REAL endpoint — exercising the full signature-verify →
 * conditional-flip → ledger path end to end. With PAYSTACK_SECRET_KEY
 * set this route 404s — no simulated money can move in a
 * production-shaped configuration.
 */
export default async function DevPayoutPage() {
  if (!isDevPayouts()) notFound()

  const payouts = await db.payout.findMany({
    where: { status: { in: ["PENDING", "PROCESSING", "FAILED"] } },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: {
      id: true,
      providerRef: true,
      amountMinor: true,
      currency: true,
      status: true,
      attempts: true,
      reason: true,
      bankCode: true,
      accountNumberLast4: true,
      createdAt: true,
      tailor: { select: { businessName: true } },
    },
  })

  const inFlight = payouts.filter((p) => p.status === "PROCESSING")
  const others = payouts.filter((p) => p.status !== "PROCESSING")

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 px-4 py-12 sm:px-6">
      <p className="text-small text-muted-foreground">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 font-medium text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <HugeiconsIcon icon={ArrowLeft02Icon} className="size-3.5" aria-hidden="true" /> Back to the marketplace
        </Link>
      </p>

      <div className="flex items-center gap-3">
        <span className="flex size-10 items-center justify-center rounded-md border border-border bg-surface-2">
          <HugeiconsIcon icon={FlaskConicalIcon} className="size-5 text-muted-foreground" aria-hidden="true" />
        </span>
        <div>
          <h1 className="font-display text-h3">Payout simulator</h1>
          <p className="text-small text-muted-foreground">
            Development only — stands in for Paystack&apos;s transfer webhooks.
          </p>
        </div>
      </div>

      <Card>
        <CardContent className="flex flex-col gap-4 p-5">
          <p className="text-small text-muted-foreground">
            Every button posts a signed webhook to <code className="font-mono text-xs">/api/webhooks/payouts</code> —
            the same code path Paystack exercises in production.
          </p>

          {inFlight.length === 0 ? (
            <p className="text-small text-muted-foreground">
              No transfers in flight. Request a payout from{" "}
              <Link
                href="/studio/earnings"
                className="font-medium text-accent-text underline-offset-4 hover:underline"
              >
                Studio → Earnings
              </Link>{" "}
              (or run the weekly sweep) and it will appear here.
            </p>
          ) : (
            <ul className="flex flex-col gap-4">
              {inFlight.map((p) => (
                <li key={p.id} className="rounded-md border border-border bg-surface p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="flex items-center gap-2 font-medium">
                      <HugeiconsIcon icon={BanknoteIcon} className="size-4 text-muted-foreground" aria-hidden="true" />
                      {formatMoney(p.amountMinor, p.currency)}
                      <span className="text-small font-normal text-muted-foreground">
                        → {p.tailor.businessName}
                      </span>
                    </p>
                    <Badge className={`font-mono text-xs ${STATUS_STYLE[p.status] ?? ""}`}>
                      {p.status}
                    </Badge>
                  </div>
                  <p className="mt-1 text-small text-muted-foreground">
                    {bankName(p.bankCode ?? "")} ····{p.accountNumberLast4 ?? "????"} · {p.reason ?? "payout"} ·{" "}
                    <code className="font-mono text-xs">{p.providerRef}</code>
                  </p>
                  <div className="mt-3">
                    <DevPayoutForm reference={p.providerRef ?? ""} />
                  </div>
                </li>
              ))}
            </ul>
          )}

          {others.length > 0 ? (
            <div className="border-t border-border pt-3">
              <p className="mb-2 text-small font-medium text-muted-foreground">
                Recent (reserved or failed — the sweep drives these)
              </p>
              <ul className="flex flex-col gap-1.5">
                {others.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 text-small">
                    <span className="text-muted-foreground">
                      {formatMoney(p.amountMinor, p.currency)} · {p.tailor.businessName} ·{" "}
                      <code className="font-mono text-xs">{p.providerRef}</code>
                    </span>
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[p.status] ?? ""}`}
                    >
                      {p.status}
                      {p.attempts > 1 ? ` ×${p.attempts}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}
