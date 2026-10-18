import type { Metadata } from "next"

import { DefaultCommissionForm } from "@/components/admin/fees/default-commission-form"
import { TailorOverrideInput } from "@/components/admin/fees/tailor-override-input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import {
  COMMISSION_BPS_BOUNDS,
  COMMISSION_BPS_DEFAULT,
  resolveCommissionBps,
} from "@/lib/payments"
import { readSettingInt, SETTING_COMMISSION_DEFAULT } from "@/lib/settings"

export const metadata: Metadata = { title: "Fees — Admin" }
export const dynamic = "force-dynamic"

/**
 * Fee & commission rules (Step 15, D-081, spec 3.12). One editable
 * platform default + the per-tailor override list (the v1 basis for
 * "per category or per tailor tier" — category fees on mixed-category
 * orders are ambiguous and deferred to Postgres scale).
 */
export default async function AdminFeesPage() {
  const [setting, tailors, feesMinor] = await Promise.all([
    readSettingInt(db, SETTING_COMMISSION_DEFAULT, COMMISSION_BPS_BOUNDS),
    db.tailorProfile.findMany({
      orderBy: { businessName: "asc" },
      select: {
        id: true,
        businessName: true,
        slug: true,
        status: true,
        commissionBps: true,
        orders: {
          where: { status: "COMPLETED" },
          select: { platformFeeMinor: true },
        },
      },
    }),
    db.ledgerEntry.aggregate({
      where: { account: "PLATFORM_FEE" },
      _sum: { creditMinor: true },
    }),
  ])

  const envBps = (() => {
    const env = Number.parseInt(process.env.DEFAULT_COMMISSION_BPS ?? "", 10)
    return Number.isInteger(env) && env >= 0 && env <= 5000 ? env : null
  })()

  const currentBps = setting ?? envBps ?? COMMISSION_BPS_DEFAULT
  const currentSource = setting !== null ? "setting" : envBps !== null ? "env" : "default"

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Fees & commission</h1>
        <p className="text-body text-muted-foreground">
          Realized commission to date: {formatMoney(feesMinor._sum.creditMinor ?? 0)} — the fee
          freezes per order at release, so changes only affect future releases.
        </p>
      </header>

      <DefaultCommissionForm currentBps={currentBps} currentSource={currentSource} />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>Per-tailor overrides</CardTitle>
          <CardDescription>
            A tailor with no override resolves to the platform default
            (currently {(currentBps / 100).toFixed(1)}%).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {tailors.map((t) => {
            const earned = t.orders.reduce((s, o) => s + o.platformFeeMinor, 0)
            const effective =
              t.commissionBps !== null
                ? t.commissionBps
                : resolveCommissionBps(t.commissionBps)
            return (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="flex min-w-0 flex-col">
                  <p className="text-small font-medium text-foreground">{t.businessName}</p>
                  <p className="text-small text-muted-foreground">
                    {t.orders.length} completed order{t.orders.length === 1 ? "" : "s"} ·{" "}
                    {formatMoney(earned)} fees realized
                    {t.commissionBps === null ? " · on the platform default" : ""}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <p className="tnum text-small text-muted-foreground">
                    effective {(effective / 100).toFixed(1)}%
                  </p>
                  <TailorOverrideInput tailorId={t.id} commissionBps={t.commissionBps} />
                </div>
              </div>
            )
          })}
        </CardContent>
      </Card>

      <p className="text-small text-muted-foreground">
        Category-level and tier-based fee rules are deferred (D-081):
        mixed-category orders make the per-category basis ambiguous, and both
        are Postgres-scale questions. Per-tailor overrides satisfy the spec's
        "per tailor tier" at v1.
      </p>
    </div>
  )
}
