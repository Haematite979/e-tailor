import type { Metadata } from "next"

import { CouponCreateForm } from "@/components/admin/coupons/coupon-create-form"
import { CouponRowActions } from "@/components/admin/coupons/coupon-row-actions"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"

export const metadata: Metadata = { title: "Coupons — Admin" }
export const dynamic = "force-dynamic"

/**
 * Promo management (Step 15, D-080, spec 3.12). Uses are counted from
 * placed orders (orders carrying couponId) — the same number the
 * checkout enforcement counts, so this console can never disagree with
 * the gate.
 */
export default async function AdminCouponsPage() {
  const coupons = await db.coupon.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      code: true,
      percentOff: true,
      amountOffMinor: true,
      maxUses: true,
      expiresAt: true,
      active: true,
      createdAt: true,
      orders: {
        select: { id: true, discountMinor: true, status: true },
      },
    },
  })

  const now = Date.now()

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-h2">Coupons</h1>
          <p className="text-body text-muted-foreground">
            Platform-funded promo codes. Uses count placed orders; pausing
            keeps old receipts readable while new checkouts refuse the code.
          </p>
        </div>
        <CouponCreateForm />
      </header>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>{coupons.length} codes</CardTitle>
          <CardDescription>Newest first.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {coupons.length === 0 ? (
            <p className="py-6 text-center text-small text-muted-foreground">
              No coupons yet — create the first one.
            </p>
          ) : (
            coupons.map((c) => {
              const uses = c.orders.length
              const funded = c.orders.reduce((s, o) => s + o.discountMinor, 0)
              const expired = c.expiresAt !== null && c.expiresAt.getTime() <= now
              const exhausted = c.maxUses !== null && uses >= c.maxUses
              return (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <p className="flex flex-wrap items-center gap-2 text-small font-medium text-foreground">
                      <span className="font-mono">{c.code}</span>
                      <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted-foreground">
                        {c.percentOff
                          ? `${c.percentOff}% off`
                          : `${formatMoney(c.amountOffMinor ?? 0)} off`}
                      </span>
                      {!c.active ? (
                        <span className="rounded-full bg-danger/10 px-2 py-0.5 text-xs text-danger">paused</span>
                      ) : expired ? (
                        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted-foreground">expired</span>
                      ) : exhausted ? (
                        <span className="rounded-full bg-warning/10 px-2 py-0.5 text-xs text-warning">exhausted</span>
                      ) : (
                        <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs text-success">live</span>
                      )}
                    </p>
                    <p className="text-small text-muted-foreground">
                      {uses}/{c.maxUses ?? "∞"} used · {formatMoney(funded)} discounted so far ·{" "}
                      {c.expiresAt
                        ? `expires ${new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(c.expiresAt)}`
                        : "no expiry"}
                    </p>
                  </div>
                  <CouponRowActions couponId={c.id} code={c.code} active={c.active} used={uses} />
                </div>
              )
            })
          )}
        </CardContent>
      </Card>
    </div>
  )
}
