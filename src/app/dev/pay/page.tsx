import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { isDevPayments } from "@/lib/payments"

import { DevPayForm } from "./form"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft02Icon, FlaskConicalIcon, ShieldCheckIcon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Dev payment simulator" }

/**
 * /dev/pay — LOCAL SIMULATOR, development only (Step 9).
 *
 * Stands in for Paystack's hosted checkout when no keys are configured,
 * exactly like the dev OTP display stands in for SMS. With
 * PAYSTACK_SECRET_KEY set this route 404s — no simulated money can move
 * in a production-shaped configuration. The amounts shown are re-read
 * from the database, never from the URL.
 */
export default async function DevPayPage({
  searchParams,
}: {
  searchParams: Promise<{ reference?: string }>
}) {
  if (!isDevPayments()) notFound()

  const { reference } = await searchParams
  const payment = reference
    ? await db.payment.findUnique({
        where: { providerRef: reference.slice(0, 64) },
        select: {
          status: true,
          amountMinor: true,
          kind: true,
          order: {
            select: { number: true, currency: true, tailor: { select: { businessName: true } } },
          },
        },
      })
    : null

  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 py-12 sm:px-6">
      <p className="text-small text-muted-foreground">
        <Link
          href="/account/orders"
          className="flex items-center gap-1.5 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <HugeiconsIcon icon={ArrowLeft02Icon} className="size-3.5" aria-hidden="true" /> Back to orders
        </Link>
      </p>

      <Card className="border-2 border-dashed border-warning/50">
        <CardContent className="flex flex-col gap-4 p-6">
          <div className="flex items-center gap-2">
            <HugeiconsIcon icon={FlaskConicalIcon} className="size-5 text-warning" aria-hidden="true" />
            <h1 className="font-display text-h3">Development simulator</h1>
            <Badge className="bg-warning/15 text-warning">DEV ONLY</Badge>
          </div>
          <p className="text-small text-muted-foreground">
            This page stands in for Paystack&apos;s hosted checkout because no
            PAYSTACK_SECRET_KEY is configured. It posts a signed webhook to the
            real endpoint, exercising the same signature-verified, idempotent
            path production traffic takes.
          </p>

          {!payment ? (
            <p role="alert" className="text-small text-danger">
              Unknown payment reference — start a payment from your order page.
            </p>
          ) : (
            <>
              <dl className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3 text-small">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Order</dt>
                  <dd className="tnum font-medium text-foreground">
                    {payment.order.number} · {payment.order.tailor.businessName}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Reference</dt>
                  <dd className="tnum font-medium text-foreground">{reference}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">Amount</dt>
                  <dd className="tnum font-display text-h3 font-semibold text-foreground">
                    {formatMoney(payment.amountMinor, payment.order.currency)}
                  </dd>
                </div>
              </dl>

              {payment.status === "PENDING" ? (
                <DevPayForm reference={reference!.slice(0, 64)} />
              ) : (
                <p className="text-small text-muted-foreground">
                  This payment is already {payment.status.toLowerCase()} — nothing
                  to simulate.
                </p>
              )}

              <p className="flex items-start gap-2 text-xs text-muted-foreground">
                <HugeiconsIcon icon={ShieldCheckIcon} className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden="true" />
                Funds are held by the platform in escrow — the tailor is paid only
                after you confirm delivery.
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
