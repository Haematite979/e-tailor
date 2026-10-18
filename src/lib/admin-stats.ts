/**
 * Admin dashboard aggregates (Step 15, D-079, spec 3.12/Section 2
 * "Dashboard (GMV, orders, take rate, disputes, new tailors)").
 *
 * Definitions — ledger-truth, never order-row arithmetic:
 * - GMV: Σ totalMinor over orders with a SUCCESS escrow deposit (money
 *   that actually entered the platform; REQUESTED carts don't count)
 * - realized fees: Σ platformFeeMinor over the same set (the fee freezes
 *   at release/ruling time — in-escrow orders contribute 0, so the take
 *   rate reads as "realized", not "projected")
 * - escrow held / tailor payable / promo spend: ledger account balances
 *
 * All queries are plain reads safe to run per request at demo scale; the
 * deploy step's cron can snapshot them if volume ever demands it.
 */
import { db } from "@/lib/db"
import { accountBalanceMinor } from "@/lib/ledger"

export type AdminSnapshot = Awaited<ReturnType<typeof loadAdminSnapshot>>

export async function loadAdminSnapshot() {
  const now = new Date()
  const twelveWeeksAgo = new Date(now.getTime() - 12 * 7 * 24 * 3600_000)
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 3600_000)

  const [
    paidOrders,
    escrowHeld,
    tailorPayable,
    promoSpend,
    platformFees,
    payoutsByStatus,
    ordersByStatus,
    disputes,
    pendingKyc,
    newTailors,
    activeTailors,
    users,
    activeListings,
    inactiveListings,
    coupons,
  ] = await Promise.all([
    db.order.findMany({
      where: { payments: { some: { kind: "ESCROW_DEPOSIT", status: "SUCCESS" } } },
      select: {
        totalMinor: true,
        platformFeeMinor: true,
        discountMinor: true,
        createdAt: true,
      },
    }),
    accountBalanceMinor("ESCROW"),
    accountBalanceMinor("TAILOR_AVAILABLE"),
    accountBalanceMinor("PROMO_EXPENSE"),
    accountBalanceMinor("PLATFORM_FEE"),
    db.payout.groupBy({ by: ["status"], _count: { _all: true }, _sum: { amountMinor: true } }),
    db.order.groupBy({ by: ["status"], _count: { _all: true } }),
    db.dispute.groupBy({ by: ["status"], _count: { _all: true } }),
    db.kycSubmission.count({ where: { status: "PENDING" } }),
    db.tailorProfile.count({ where: { createdAt: { gte: thirtyDaysAgo } } }),
    db.tailorProfile.count({ where: { status: "ACTIVE" } }),
    db.user.count(),
    db.listing.count({ where: { active: true } }),
    db.listing.count({ where: { active: false } }),
    db.coupon.count(),
  ])

  const gmvMinor = paidOrders.reduce((sum, o) => sum + o.totalMinor, 0)
  const feesMinor = paidOrders.reduce((sum, o) => sum + o.platformFeeMinor, 0)
  const promoFundedMinor = paidOrders.reduce((sum, o) => sum + o.discountMinor, 0)

  // 12 weekly GMV buckets, oldest first, aligned to Monday 00:00 local.
  const weeks: { start: Date; gmvMinor: number }[] = []
  const monday = new Date(now)
  monday.setHours(0, 0, 0, 0)
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7))
  for (let i = 11; i >= 0; i--) {
    const start = new Date(monday.getTime() - i * 7 * 24 * 3600_000)
    weeks.push({ start, gmvMinor: 0 })
  }
  for (const order of paidOrders) {
    if (order.createdAt < twelveWeeksAgo) continue
    const t = order.createdAt.getTime()
    for (let i = weeks.length - 1; i >= 0; i--) {
      if (t >= weeks[i].start.getTime()) {
        weeks[i].gmvMinor += order.totalMinor
        break
      }
    }
  }

  const statusCount = (name: string) =>
    ordersByStatus.find((s) => s.status === name)?._count._all ?? 0
  const payoutRow = (name: string) =>
    payoutsByStatus.find((p) => p.status === name)

  return {
    gmvMinor,
    feesMinor,
    promoFundedMinor,
    takeRate: gmvMinor > 0 ? feesMinor / gmvMinor : null,
    escrowHeldMinor: escrowHeld,
    tailorPayableMinor: tailorPayable,
    promoSpendMinor: promoSpend, // ledger truth (equals promoFunded on released orders)
    platformFeeLedgerMinor: platformFees,
    paidOrderCount: paidOrders.length,
    weeks,
    ordersByStatus: Object.fromEntries(
      ordersByStatus.map((s) => [s.status, s._count._all]),
    ) as Record<string, number>,
    payouts: {
      pending: payoutRow("PENDING")?._count._all ?? 0,
      pendingMinor: payoutRow("PENDING")?._sum.amountMinor ?? 0,
      processing: payoutRow("PROCESSING")?._count._all ?? 0,
      processingMinor: payoutRow("PROCESSING")?._sum.amountMinor ?? 0,
      paid: payoutRow("PAID")?._count._all ?? 0,
      paidMinor: payoutRow("PAID")?._sum.amountMinor ?? 0,
      failed: payoutRow("FAILED")?._count._all ?? 0,
      failedMinor: payoutRow("FAILED")?._sum.amountMinor ?? 0,
    },
    disputes: {
      active:
        (disputes.find((d) => d.status === "OPEN")?._count._all ?? 0) +
        (disputes.find((d) => d.status === "TAILOR_RESPONDED")?._count._all ?? 0) +
        (disputes.find((d) => d.status === "UNDER_REVIEW")?._count._all ?? 0),
      resolved: disputes.find((d) => d.status === "RESOLVED")?._count._all ?? 0,
    },
    pendingKyc,
    newTailors,
    activeTailors,
    users,
    activeListings,
    inactiveListings,
    coupons,
    completed: statusCount("COMPLETED"),
    inFlightOrders:
      statusCount("PAID_ESCROW") +
      statusCount("IN_PROGRESS") +
      statusCount("READY_FOR_FITTING") +
      statusCount("ADJUSTMENTS") +
      statusCount("READY_FOR_DELIVERY"),
  }
}
