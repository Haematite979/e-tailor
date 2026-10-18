/**
 * Post-seed verification (Step 15): Amaka's verified numbers are
 * untouched, the ledger balances, and every seeded artifact exists.
 * Run: bun scripts/verify-seed15.ts
 */
import { PrismaClient } from "@prisma/client"

const db = new PrismaClient()

async function main() {
  const agg = await db.ledgerEntry.aggregate({ _sum: { debitMinor: true, creditMinor: true } })
  console.log(
    `ledger: DR ${agg._sum.debitMinor} / CR ${agg._sum.creditMinor} → ${
      agg._sum.debitMinor === agg._sum.creditMinor ? "BALANCED" : "OUT OF BALANCE"
    }`,
  )

  const amaka = await db.tailorProfile.findUnique({
    where: { slug: "amaka-stitches" },
    select: { id: true, businessName: true, ratingAvg: true, ratingCount: true },
  })
  if (!amaka) throw new Error("amaka missing")
  const avail = await db.ledgerEntry.aggregate({
    where: { account: "TAILOR_AVAILABLE", OR: [{ order: { tailorId: amaka.id } }, { payout: { tailorId: amaka.id } }] },
    _sum: { creditMinor: true, debitMinor: true },
  })
  console.log(
    `${amaka.businessName}: rating ${amaka.ratingAvg} (${amaka.ratingCount} reviews), available ${(avail._sum.creditMinor! - avail._sum.debitMinor!) / 100} naira`,
  )

  const [coupons, setting, hidden, reported, failed] = await Promise.all([
    db.coupon.findMany({ select: { code: true, percentOff: true, amountOffMinor: true, maxUses: true, expiresAt: true, active: true } }),
    db.platformSetting.findMany(),
    db.review.count({ where: { approved: false } }),
    db.auditLog.count({ where: { action: "review.reported" } }),
    db.payout.findMany({ where: { status: "FAILED" }, select: { amountMinor: true, reason: true } }),
  ])
  console.log("coupons:", coupons.map((c) => `${c.code}(${c.percentOff ?? (c.amountOffMinor ?? 0) / 100}₦, max ${c.maxUses ?? "∞"})`))
  console.log("settings:", setting)
  console.log(`hidden reviews: ${hidden}, reported rows: ${reported}, failed payouts: ${failed.length ? `${failed[0].amountMinor / 100}₦ — ${failed[0].reason}` : "none"}`)

  const chinedu = await db.tailorProfile.findUnique({
    where: { slug: "eze-and-sons" },
    select: { ratingAvg: true, ratingCount: true, disputeRate: true },
  })
  console.log(`chinedu: rating ${chinedu?.ratingAvg} (${chinedu?.ratingCount} — hidden review excluded), disputeRate ${chinedu?.disputeRate}`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => db.$disconnect())
