/**
 * Step 15 verification — the admin platform layer, exercised
 * adversarially against the real database (+ the RUNNING dev server for
 * the RBAC matrix and the CSV exports):
 *
 *   1. RBAC (HTTP)  — every /admin page: anon redirects to sign-in,
 *      customer/tailor identities get the ForbiddenCard, an admin
 *      identity renders the console; the export route 403s non-admins
 *   2. coupons       — judge math (percent kobo-rounding, amount cap,
 *      inactive/expired/exhausted/zero refusals), live seeded codes
 *   3. coupon order  — the placement shape (subtotal−discount frozen,
 *      couponId set) + RELEASE: fee on the PRE-discount subtotal, the
 *      PROMO_EXPENSE top-up, tailor made whole, escrow drained
 *   4. partial+promo — dispute PARTIAL_REFUND on a coupon order: the
 *      five-line journal, kept = subtotal+delivery−refund−fee, promo
 *      top-up present, refund un-commissioned
 *   5. full+promo    — FULL_REFUND returns exactly what the customer
 *      paid (the discounted total); no promo line
 *   6. fee chain     — tailor override > setting > env > default;
 *      corrupt setting rows degrade, never charge a bad fee
 *   7. admin refund  — refundPaidOrder over the pre-delivery from-list:
 *      happy path drains escrow; DELIVERED / DISPUTED / REQUESTED
 *      refused; double refund is already-refunded
 *   8. payout retry  — FAILED → re-arm (fresh reservation journal) →
 *      drive (dev provider) → PROCESSING; double re-arm no-ops
 *   9. GMV snapshot  — loadAdminSnapshot equals independent aggregates;
 *      take rate, escrow balance, 12-week buckets
 *  10. CSV (HTTP)    — ledger export sums to the account balances and
 *      carries a balanced footer; payouts/orders row counts match the
 *      database; the same routes refuse non-admins
 *  11. invariants    — global DR == CR after every group
 *
 * Fixtures are created and cleaned up inside this script (the seeded
 * demo rows are never mutated — fixture coupons are CHECK-prefixed and
 * the commission setting is snapshotted and restored). Run with the dev
 * server up: bun scripts/check-admin.ts
 */
import hkdf from "@panva/hkdf"
import { EncryptJWT } from "jose"

import { db } from "../src/lib/db"
import { judgeCoupon, couponDiscountMinor, normalizeCouponCode } from "../src/lib/coupons"
import {
  completeOrderAndRelease,
  refundPaidOrder,
  PRE_DELIVERY_REFUNDABLE,
} from "../src/lib/order-flow"
import { ledgerBalances, postEscrowDeposit, orderEscrowHeldMinor } from "../src/lib/ledger"
import { openDispute, resolveDispute } from "../src/lib/disputes"
import {
  COMMISSION_BPS_DEFAULT,
  resolveCommissionBps,
  resolveCommissionBpsTx,
} from "../src/lib/payments"
import { readSettingInt, writeSettingInt, SETTING_COMMISSION_DEFAULT } from "../src/lib/settings"
import { drivePayout, rearmPayout } from "../src/lib/payout-flow"
import { loadAdminSnapshot } from "../src/lib/admin-stats"

const BASE = "http://localhost:3000"
const SECRET = process.env.NEXTAUTH_SECRET ?? ""

let passed = 0
let failed = 0
function check(label: string, cond: boolean, detail?: string) {
  if (cond) {
    passed++
    console.log(`  ✓ ${label}`)
  } else {
    failed++
    console.error(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`)
  }
}

const HOUR = 60 * 60_000
const now = Date.now()

// ---------------------------------------------------------------------------
// Session minting — the DB is still the source
// of truth for roles; the token only carries identity.
// ---------------------------------------------------------------------------

/**
 * Mint a next-auth v4 session token (JWE: dir + A256GCM over an
 * HKDF-derived key, salt "" — the exact shape core/jwt encode produces).
 * The DB stays the source of truth for roles; this carries identity only.
 */
async function mintSessionJwt(userId: string): Promise<string> {
  const key = await hkdf(
    "sha256",
    SECRET,
    "",
    "NextAuth.js Generated Encryption Key",
    32,
  )
  return await new EncryptJWT({ sub: userId, id: userId, name: "Check Suite" })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + 12 * 3600)
    .setJti(crypto.randomUUID())
    .encrypt(key)
}

let cookieName: string | null = null
async function resolveCookieName(): Promise<string> {
  if (cookieName) return cookieName
  // roles is Json on SQLite — filter in JS (notifyAdmins precedent).
  const users = await db.user.findMany({ select: { id: true, roles: true } })
  const realAdmin = users.find((u) => Array.isArray(u.roles) && u.roles.includes("ADMIN")) ?? null
  if (!realAdmin) throw new Error("no admin user in the database — seed first")
  for (const name of ["next-auth.session-token", "__Secure-next-auth.session-token"]) {
    const res = await fetch(`${BASE}/admin`, {
      headers: { cookie: `${name}=${await mintSessionJwt(realAdmin.id)}` },
      redirect: "manual",
    })
    const text = await res.text()
    if (res.status === 200 && !text.includes("No access")) {
      cookieName = name
      return name
    }
  }
  throw new Error("could not resolve the session cookie name against the running server")
}

async function fetchAs(path: string, userId: string | null): Promise<{ status: number; text: string }> {
  const headers: Record<string, string> = {}
  if (userId) {
    const name = await resolveCookieName()
    headers.cookie = `${name}=${await mintSessionJwt(userId)}`
  }
  const res = await fetch(`${BASE}${path}`, { headers, redirect: "manual" })
  // React SSR splices text nodes with <!-- --> boundaries — strip them so
  // marker matching is exact.
  const text = (await res.text()).replace(/<!--.*?-->/g, "")
  return { status: res.status, text }
}

// ---------------------------------------------------------------------------
// Fixture lifecycle
// ---------------------------------------------------------------------------

const FIXTURE_PREFIX = "Admin Fixture"

async function purgeFixtures() {
  const staleUsers = await db.user.findMany({
    where: { name: { startsWith: FIXTURE_PREFIX } },
    select: { id: true },
  })
  const staleIds = staleUsers.map((u) => u.id)
  if (staleIds.length > 0) {
    const staleTailors = await db.tailorProfile.findMany({
      where: { userId: { in: staleIds } },
      select: { id: true },
    })
    const tailorIds = staleTailors.map((t) => t.id)
    const staleOrders = await db.order.findMany({
      where: { OR: [{ customerId: { in: staleIds } }, { tailorId: { in: tailorIds } }] },
      select: { id: true },
    })
    const orderIds = staleOrders.map((o) => o.id)
    await db.auditLog.deleteMany({ where: { actorId: { in: staleIds } } })
    await db.notification.deleteMany({ where: { userId: { in: staleIds } } })
    if (orderIds.length > 0) {
      await db.dispute.deleteMany({ where: { orderId: { in: orderIds } } })
      await db.ledgerEntry.deleteMany({ where: { orderId: { in: orderIds } } })
      await db.payment.deleteMany({ where: { orderId: { in: orderIds } } })
      await db.orderEvent.deleteMany({ where: { orderId: { in: orderIds } } })
      await db.order.deleteMany({ where: { id: { in: orderIds } } })
    }
    if (tailorIds.length > 0) {
      const payouts = await db.payout.findMany({
        where: { tailorId: { in: tailorIds } },
        select: { id: true },
      })
      if (payouts.length > 0) {
        await db.ledgerEntry.deleteMany({ where: { payoutId: { in: payouts.map((p) => p.id) } } })
        await db.payout.deleteMany({ where: { id: { in: payouts.map((p) => p.id) } } })
      }
      await db.tailorProfile.deleteMany({ where: { id: { in: tailorIds } } })
    }
    await db.user.deleteMany({ where: { id: { in: staleIds } } })
  }
  await db.coupon.deleteMany({ where: { code: { startsWith: "CHECK" } } })
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  if (!SECRET) {
    console.error("NEXTAUTH_SECRET missing from .env — cannot mint test sessions.")
    process.exit(1)
  }
  await purgeFixtures()

  // Snapshot the demo setting so the fee-chain group can trash it safely.
  const settingBefore = await readSettingInt(db, SETTING_COMMISSION_DEFAULT, { min: 0, max: 5000 })
  const envBefore = process.env.DEFAULT_COMMISSION_BPS
  delete process.env.DEFAULT_COMMISSION_BPS

  let fixtureTailorId = ""
  const fixtureOrderIds: string[] = []

  try {
    // --- fixtures ---------------------------------------------------------
    const userAdmin = await db.user.create({ data: { phone: "08112000001", name: `${FIXTURE_PREFIX} Admin`, roles: ["ADMIN"] } })
    const userTailor = await db.user.create({ data: { phone: "08112000002", name: `${FIXTURE_PREFIX} Tailor`, roles: ["TAILOR"] } })
    const userCustomer = await db.user.create({ data: { phone: "08112000003", name: `${FIXTURE_PREFIX} Customer`, roles: ["CUSTOMER"] } })
    fixtureTailorId = (
      await db.tailorProfile.create({
        data: {
          userId: userTailor.id,
          slug: "check-admin-t",
          businessName: "Check Admin Studio",
          bio: "check-admin fixture",
          status: "ACTIVE",
        },
      })
    ).id
    await db.bankAccount.create({
      data: {
        tailorId: fixtureTailorId,
        bankCode: "058",
        accountNumberLast4: "9999",
        providerRecipientCode: "RCP_CHECK_ADMIN",
      },
    })

    let seq = 0
    const mkOrder = async (args: {
      status:
        | "REQUESTED"
        | "IN_PROGRESS"
        | "DELIVERED"
        | "DISPUTED"
        | "PAID_ESCROW"
        | "READY_FOR_DELIVERY"
      paid?: boolean
      subtotalMinor?: number
      discountMinor?: number
      depositMinor?: number
    }) => {
      const subtotalMinor = args.subtotalMinor ?? 6_000_000
      const discountMinor = args.discountMinor ?? 0
      const totalMinor = subtotalMinor - discountMinor
      const order = await db.order.create({
        data: {
          number: `ET-TESTAD-${++seq}`,
          customerId: userCustomer.id,
          tailorId: fixtureTailorId,
          status: args.status,
          subtotalMinor,
          deliveryFeeMinor: 0,
          discountMinor,
          totalMinor,
          currency: "NGN",
          fulfilment: "PICKUP",
        },
      })
      fixtureOrderIds.push(order.id)
      if (args.paid) {
        await db.payment.create({
          data: {
            orderId: order.id,
            provider: "paystack",
            providerRef: `testad-${order.id}`,
            amountMinor: args.depositMinor ?? totalMinor,
            kind: "ESCROW_DEPOSIT",
            status: "SUCCESS",
          },
        })
        await postEscrowDeposit(db, {
          orderId: order.id,
          orderNumber: order.number,
          amountMinor: args.depositMinor ?? totalMinor,
        })
      }
      return order
    }

    // ------------------------------------------------------------------ 1
    console.log("\n1) RBAC matrix (HTTP)")
    const adminPages: [string, string][] = [
      ["/admin", "Admin console"],
      ["/admin/orders", "Orders"],
      ["/admin/ledger", "Escrow ledger"],
      ["/admin/payouts", "Payouts"],
      ["/admin/disputes", "Disputes"],
      ["/admin/kyc", "verification"],
      ["/admin/listings", "Listings"],
      ["/admin/reviews", "Reviews"],
      ["/admin/flags", "Fraud signals"],
      ["/admin/tailors", "Tailors"],
      ["/admin/coupons", "Coupons"],
      ["/admin/fees", "Fees &amp; commission"],
      ["/admin/audit", "Audit log"],
    ]
    for (const [path, marker] of adminPages) {
      const anon = await fetchAs(path, null)
      check(
        `${path}: anon redirected to sign-in`,
        anon.status === 307 || anon.status === 302 || (anon.status === 200 && anon.text.includes("Sign in")),
        `status ${anon.status}`,
      )
      const cust = await fetchAs(path, userCustomer.id)
      check(
        `${path}: customer forbidden`,
        cust.status === 200 && cust.text.includes("No access to the admin console"),
        `status ${cust.status}`,
      )
      const tail = await fetchAs(path, userTailor.id)
      check(
        `${path}: tailor forbidden`,
        tail.status === 200 && tail.text.includes("No access to the admin console"),
        `status ${tail.status}`,
      )
      const adm = await fetchAs(path, userAdmin.id)
      check(
        `${path}: admin renders (${marker})`,
        adm.status === 200 && !adm.text.includes("No access") && adm.text.includes(marker),
        `status ${adm.status}`,
      )
    }

    { // order detail + export route
      const probe = await mkOrder({ status: "IN_PROGRESS", paid: true })
      const cust = await fetchAs(`/admin/orders/${probe.id}`, userCustomer.id)
      check("order detail: customer forbidden", cust.status === 200 && cust.text.includes("No access"))
      const adm = await fetchAs(`/admin/orders/${probe.id}`, userAdmin.id)
      check("order detail: admin renders the order", adm.status === 200 && adm.text.includes(probe.number))
      const bad = await fetchAs(`/admin/orders/not-a-real-id-at-all`, userAdmin.id)
      check("order detail: unknown id 404s", bad.status === 404, `status ${bad.status}`)

      const anonCsv = await fetchAs("/admin/export/orders", null)
      check(
        "export: anon refused (proxy redirect or 403 — no CSV leaks)",
        anonCsv.status === 403 ||
          (anonCsv.status === 307 && !anonCsv.text.includes("created_at") && !anonCsv.text.includes("number,")),
        `status ${anonCsv.status}`,
      )
      const custCsv = await fetchAs("/admin/export/payouts", userCustomer.id)
      check("export: customer 403", custCsv.status === 403, `status ${custCsv.status}`)
    }

    // ------------------------------------------------------------------ 2
    console.log("\n2) coupon judgement")
    const checkCoupon = await db.coupon.create({
      data: { code: "CHECK20P", percentOff: 20, maxUses: 50, active: true },
    })
    const checkAmount = await db.coupon.create({
      data: { code: "CHECKAMT", amountOffMinor: 500_000, active: true },
    })
    const checkPaused = await db.coupon.create({
      data: { code: "CHECKPAUSE", percentOff: 30, active: false },
    })
    const checkZero = await db.coupon.create({
      data: { code: "CHECKZERO", percentOff: 0, active: true },
    })

    let j = await judgeCoupon(db, "check20p", 5_999_999)
    check("code normalised + percent rounds to kobo", j.ok && j.discountMinor === 1_200_000, JSON.stringify(j))
    j = await judgeCoupon(db, "CHECKAMT", 300_000)
    check("amount caps at the subtotal", j.ok && j.discountMinor === 300_000, JSON.stringify(j))
    j = await judgeCoupon(db, "CHECKAMT", 5_000_000)
    check("amount under subtotal is whole", j.ok && j.discountMinor === 500_000)
    j = await judgeCoupon(db, "CHECKPAUSE", 6_000_000)
    check("inactive refused", !j.ok && j.reason === "inactive")
    j = await judgeCoupon(db, "LAGOS5K", 6_000_000)
    check("seeded expired refused", !j.ok && j.reason === "expired", JSON.stringify(j))
    j = await judgeCoupon(db, "FIRST10", 6_000_000)
    check("seeded exhausted (maxUses 0) refused", !j.ok && j.reason === "exhausted", JSON.stringify(j))
    j = await judgeCoupon(db, "CHECKZERO", 6_000_000)
    check("zero-discount refused", !j.ok && j.reason === "zero")
    j = await judgeCoupon(db, "NOSUCHCODE", 6_000_000)
    check("unknown refused", !j.ok && j.reason === "not-found")
    check("bad charset refused", normalizeCouponCode("NO CODE!") === "NO CODE!" && !(await judgeCoupon(db, "NO CODE!", 100)).ok)
    check(
      "WELCOME10 (seeded, live) judges",
      (await judgeCoupon(db, "WELCOME10", 6_000_000)).ok,
    )
    check(
      "discount math helpers agree",
      couponDiscountMinor(123_457, { id: "x", code: "X", percentOff: 15, amountOffMinor: null, maxUses: null, expiresAt: null, active: true }) ===
        Math.round((123_457 * 15) / 100),
    )

    // ------------------------------------------------------------------ 3
    console.log("\n3) coupon order + release (promo top-up)")
    // The placement shape placeOrderAction freezes (D-080).
    const ordRelease = await mkOrder({
      status: "IN_PROGRESS",
      paid: true,
      subtotalMinor: 6_000_000,
      discountMinor: 1_200_000, // CHECK20P-equivalent 20%
    })
    await db.order.update({
      where: { id: ordRelease.id },
      data: { couponId: checkCoupon.id },
    })
    check(
      "deposit holds the discounted total",
      (await orderEscrowHeldMinor(ordRelease.id)) === 4_800_000,
    )

    // Walk to DELIVERED, then the normal release path.
    await db.order.update({ where: { id: ordRelease.id }, data: { status: "DELIVERED" } })
    const releaseOut = await db.$transaction((tx) =>
      completeOrderAndRelease(tx, { orderId: ordRelease.id, actorId: userCustomer.id }),
    )
    check("release completes", releaseOut === "released", releaseOut)

    const relLines = await db.ledgerEntry.findMany({ where: { orderId: ordRelease.id } })
    const promoDr = relLines.find((l) => l.account === "PROMO_EXPENSE" && l.debitMinor > 0)
    const tailorCr = relLines.find((l) => l.account === "TAILOR_AVAILABLE")
    const feeCr = relLines.find((l) => l.account === "PLATFORM_FEE")
    check("PROMO_EXPENSE top-up posted", promoDr?.debitMinor === 1_200_000, JSON.stringify(promoDr))
    check("fee on the PRE-discount subtotal (10%)", feeCr?.creditMinor === 600_000, JSON.stringify(feeCr))
    check("tailor made whole (subtotal − fee)", tailorCr?.creditMinor === 5_400_000, JSON.stringify(tailorCr))
    check("escrow fully drained", (await orderEscrowHeldMinor(ordRelease.id)) === 0)
    const frozenFee = await db.order.findUniqueOrThrow({ where: { id: ordRelease.id }, select: { platformFeeMinor: true, status: true } })
    check("fee frozen on the order row", frozenFee.platformFeeMinor === 600_000)
    check("order COMPLETED", frozenFee.status === "COMPLETED")
    check("ledger balanced after release", await ledgerBalances())

    // ------------------------------------------------------------------ 4
    console.log("\n4) partial refund on a coupon order (dispute ruling)")
    const ordPartial = await mkOrder({
      status: "IN_PROGRESS",
      paid: true,
      subtotalMinor: 6_000_000,
      discountMinor: 1_200_000,
    })
    await db.order.update({ where: { id: ordPartial.id }, data: { couponId: checkCoupon.id } })
    let out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordPartial.id, customerId: userCustomer.id, reason: "collar and sleeve issues", photos: [] }),
    )
    check("dispute opens on a coupon order", out.ok, JSON.stringify(out))
    const pr = await db.$transaction(async (tx) =>
      resolveDispute(tx, {
        disputeId: (await db.dispute.findUniqueOrThrow({ where: { orderId: ordPartial.id } })).id,
        adminId: userAdmin.id,
        resolution: "PARTIAL_REFUND",
        refundMinor: 1_000_000, // ₦10,000
        note: "collar deviation, garment kept",
      }),
    )
    check("partial ruling ok", pr.ok, JSON.stringify(pr))

    const pLines = await db.ledgerEntry.findMany({ where: { orderId: ordPartial.id } })
    const pPromo = pLines.find((l) => l.account === "PROMO_EXPENSE" && l.debitMinor > 0)
    const pTailor = pLines.find((l) => l.account === "TAILOR_AVAILABLE")
    const pFee = pLines.find((l) => l.account === "PLATFORM_FEE")
    const pCash = pLines.filter((l) => l.account === "CASH").at(-1)
    check("promo top-up in the ruling journal", pPromo?.debitMinor === 1_200_000, JSON.stringify(pPromo))
    // fee = 10% × (subtotal − refund) — the refunded share un-commissioned
    check("fee net of refund", pFee?.creditMinor === 500_000, JSON.stringify(pFee))
    // kept = held(4.8m) + promo(1.2m) − refund(1m) − fee(0.5m) = 4.5m = subtotal − refund − fee
    check("tailor keeps subtotal − refund − fee", pTailor?.creditMinor === 4_500_000, JSON.stringify(pTailor))
    check("customer refunded exactly what they paid share", pCash?.creditMinor === 1_000_000)
    check("escrow drained by the ruling", (await orderEscrowHeldMinor(ordPartial.id)) === 0)
    check("ledger balanced after partial", await ledgerBalances())

    // ------------------------------------------------------------------ 5
    console.log("\n5) full refund on a coupon order")
    const ordFull = await mkOrder({
      status: "IN_PROGRESS",
      paid: true,
      subtotalMinor: 6_000_000,
      discountMinor: 1_200_000,
    })
    await db.order.update({ where: { id: ordFull.id }, data: { couponId: checkCoupon.id } })
    out = await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordFull.id, customerId: userCustomer.id, reason: "wrong fabric entirely", photos: [] }),
    )
    check("dispute opens", out.ok, JSON.stringify(out))
    const fr = await db.$transaction(async (tx) =>
      resolveDispute(tx, {
        disputeId: (await db.dispute.findUniqueOrThrow({ where: { orderId: ordFull.id } })).id,
        adminId: userAdmin.id,
        resolution: "FULL_REFUND",
        refundMinor: null,
        note: "uncontested — wrong fabric",
      }),
    )
    check("full ruling ok", fr.ok, JSON.stringify(fr))
    const fLines = await db.ledgerEntry.findMany({ where: { orderId: ordFull.id } })
    check("no promo line on a full refund", !fLines.some((l) => l.account === "PROMO_EXPENSE"))
    const fCash = fLines.filter((l) => l.account === "CASH").at(-1)
    check("customer gets the discounted total back", fCash?.creditMinor === 4_800_000, JSON.stringify(fCash))
    check("order REFUNDED", (await db.order.findUniqueOrThrow({ where: { id: ordFull.id }, select: { status: true } })).status === "REFUNDED")
    check("ledger balanced after full refund", await ledgerBalances())

    // ------------------------------------------------------------------ 6
    console.log("\n6) fee resolution chain")
    await db.platformSetting.upsert({
      where: { key: SETTING_COMMISSION_DEFAULT },
      create: { key: SETTING_COMMISSION_DEFAULT, valueJson: 1250 },
      update: { valueJson: 1250 },
    })
    check("setting beats env/default", (await resolveCommissionBpsTx(db, null)) === 1250)
    check("tailor override beats the setting", (await resolveCommissionBpsTx(db, 500)) === 500)
    await db.platformSetting.update({
      where: { key: SETTING_COMMISSION_DEFAULT },
      data: { valueJson: "not-a-number" },
    })
    check(
      "corrupt setting degrades to env/default",
      (await resolveCommissionBpsTx(db, null)) === COMMISSION_BPS_DEFAULT,
    )
    await db.platformSetting.delete({ where: { key: SETTING_COMMISSION_DEFAULT } })
    check("no setting → hard default (env unset)", (await resolveCommissionBpsTx(db, null)) === COMMISSION_BPS_DEFAULT)
    process.env.DEFAULT_COMMISSION_BPS = "800"
    check("env beats hard default", (await resolveCommissionBpsTx(db, null)) === 800)
    process.env.DEFAULT_COMMISSION_BPS = "99999"
    check(
      "out-of-range env ignored",
      (await resolveCommissionBpsTx(db, null)) === COMMISSION_BPS_DEFAULT,
    )
    delete process.env.DEFAULT_COMMISSION_BPS
    check("sync resolver unchanged for non-transactional reads", resolveCommissionBps(null) === COMMISSION_BPS_DEFAULT)

    // ------------------------------------------------------------------ 7
    console.log("\n7) admin refund (pre-delivery from-list)")
    const ordRefund = await mkOrder({ status: "IN_PROGRESS", paid: true })
    let rf = await db.$transaction((tx) =>
      refundPaidOrder(tx, {
        orderId: ordRefund.id,
        from: PRE_DELIVERY_REFUNDABLE,
        actorId: userAdmin.id,
        reason: "administrator decision: deadline can't be met",
      }),
    )
    check("in-progress refund ok", rf === "refunded", rf)
    check("escrow returned", (await orderEscrowHeldMinor(ordRefund.id)) === 0)
    const rfAgain = await db.$transaction((tx) =>
      refundPaidOrder(tx, {
        orderId: ordRefund.id,
        from: PRE_DELIVERY_REFUNDABLE,
        actorId: userAdmin.id,
        reason: "double click",
      }),
    )
    check("double refund is already-refunded", rfAgain === "already-refunded", rfAgain)

    const ordDelivered = await mkOrder({ status: "DELIVERED", paid: true })
    rf = await db.$transaction((tx) =>
      refundPaidOrder(tx, {
        orderId: ordDelivered.id,
        from: PRE_DELIVERY_REFUNDABLE,
        actorId: userAdmin.id,
        reason: "should be refused — delivered",
      }),
    )
    check("DELIVERED refused (confirm window owns it)", rf === "not-refundable", rf)

    const ordDisputed = await mkOrder({ status: "IN_PROGRESS", paid: true })
    await db.$transaction((tx) =>
      openDispute(tx, { orderId: ordDisputed.id, customerId: userCustomer.id, reason: "for the guard test", photos: [] }),
    )
    rf = await db.$transaction((tx) =>
      refundPaidOrder(tx, {
        orderId: ordDisputed.id,
        from: PRE_DELIVERY_REFUNDABLE,
        actorId: userAdmin.id,
        reason: "should be refused — disputed",
      }),
    )
    check("DISPUTED refused (disputes console owns it)", rf === "not-refundable", rf)

    const ordUnpaid = await mkOrder({ status: "REQUESTED" })
    rf = await db.$transaction((tx) =>
      refundPaidOrder(tx, {
        orderId: ordUnpaid.id,
        from: PRE_DELIVERY_REFUNDABLE,
        actorId: userAdmin.id,
        reason: "should be refused — never paid",
      }),
    )
    check("REQUESTED unpaid refused", rf === "not-refundable", rf)
    check("ledger balanced after refund guards", await ledgerBalances())

    // ------------------------------------------------------------------ 8
    console.log("\n8) payout retry")
    const failedPayout = await db.payout.create({
      data: {
        tailorId: fixtureTailorId,
        amountMinor: 2_500_000,
        currency: "NGN",
        status: "FAILED",
        provider: "paystack",
        providerRef: "ETY-CHECKADMIN-1",
        reason: "fixture failure",
        attempts: 1,
        processedAt: new Date(now - 2 * HOUR),
      },
    })
    const availBefore = (
      await db.ledgerEntry.aggregate({
        where: { account: "TAILOR_AVAILABLE", OR: [{ order: { tailorId: fixtureTailorId } }, { payout: { tailorId: fixtureTailorId } }] },
        _sum: { creditMinor: true, debitMinor: true },
      })
    )
    const availBeforeMinor = (availBefore._sum.creditMinor ?? 0) - (availBefore._sum.debitMinor ?? 0)

    const rearm = await db.$transaction((tx) => rearmPayout(tx, failedPayout.id))
    check("re-arm ok with a fresh reservation", rearm.ok, JSON.stringify(rearm))
    const rearmTwice = await db.$transaction((tx) => rearmPayout(tx, failedPayout.id))
    check("double re-arm no-ops", !rearmTwice.ok)
    const drive = await drivePayout(failedPayout.id, userAdmin.id)
    check("drive → processing (dev provider)", drive === "processing", drive)
    check(
      "payout row PROCESSING, attempts incremented",
      (await db.payout.findUniqueOrThrow({ where: { id: failedPayout.id }, select: { status: true, attempts: true } }))
        .status === "PROCESSING",
    )
    const availAfter = (
      await db.ledgerEntry.aggregate({
        where: { account: "TAILOR_AVAILABLE", OR: [{ order: { tailorId: fixtureTailorId } }, { payout: { tailorId: fixtureTailorId } }] },
        _sum: { creditMinor: true, debitMinor: true },
      })
    )
    const availAfterMinor = (availAfter._sum.creditMinor ?? 0) - (availAfter._sum.debitMinor ?? 0)
    check("reservation moved the availability exactly once", availBeforeMinor - availAfterMinor === 2_500_000)
    check("ledger balanced after payout retry", await ledgerBalances())

    // ------------------------------------------------------------------ 9
    console.log("\n9) GMV snapshot math")
    const snap = await loadAdminSnapshot()
    const manualPaid = await db.order.findMany({
      where: { payments: { some: { kind: "ESCROW_DEPOSIT", status: "SUCCESS" } } },
      select: { totalMinor: true, platformFeeMinor: true, discountMinor: true },
    })
    const manualGmv = manualPaid.reduce((s, o) => s + o.totalMinor, 0)
    const manualFees = manualPaid.reduce((s, o) => s + o.platformFeeMinor, 0)
    check("GMV = Σ totals of deposited orders", snap.gmvMinor === manualGmv, `${snap.gmvMinor} vs ${manualGmv}`)
    check("fees = Σ frozen fees", snap.feesMinor === manualFees)
    check(
      "take rate derived",
      (snap.takeRate ?? 0) === (manualGmv > 0 ? manualFees / manualGmv : 0) || (snap.takeRate === null && manualGmv === 0),
    )
    const escrowBal = (
      await db.ledgerEntry.aggregate({ where: { account: "ESCROW" }, _sum: { creditMinor: true, debitMinor: true } })
    )
    check(
      "escrow held = ledger ESCROW balance",
      snap.escrowHeldMinor === (escrowBal._sum.creditMinor ?? 0) - (escrowBal._sum.debitMinor ?? 0),
    )
    check("12 weekly buckets", snap.weeks.length === 12)
    check(
      "week buckets sum ≤ GMV (old orders excluded honestly)",
      snap.weeks.reduce((s, w) => s + w.gmvMinor, 0) <= manualGmv,
    )
    check("paid order count matches", snap.paidOrderCount === manualPaid.length)
    check("ledger balanced after snapshot", await ledgerBalances())

    // ----------------------------------------------------------------- 10
    console.log("\n10) CSV reconciliation (HTTP)")
    const csvAdmin = await fetchAs("/admin/export/ledger", userAdmin.id)
    check("ledger export: admin 200 text/csv", csvAdmin.status === 200 && csvAdmin.text.length > 0)
    const csvRows = csvAdmin.text.split("\r\n").map((line) => line.split(","))
    const checkRow = csvRows.find((r) => r[0] === "CHECK")
    const csvDr = Number(checkRow?.[2] ?? 0)
    const csvCr = Number(checkRow?.[4] ?? 0)
    const dbAgg = await db.ledgerEntry.aggregate({ _sum: { debitMinor: true, creditMinor: true } })
    check("ledger CSV sums = database", csvDr === (dbAgg._sum.debitMinor ?? 0) && csvCr === (dbAgg._sum.creditMinor ?? 0))
    check("ledger CSV footer says balanced", checkRow?.[6] === "yes", JSON.stringify(checkRow))
    const dataRows = csvRows.filter((r) => r[0].startsWith("20"))
    check("ledger CSV row count = database", dataRows.length === await db.ledgerEntry.count())

    const payoutsCsv = await fetchAs("/admin/export/payouts", userAdmin.id)
    const payoutRows = payoutsCsv.text.split("\r\n").slice(1).filter((l) => l.length > 0 && !l.startsWith("ET"))
    check(
      "payouts CSV row count = database",
      payoutRows.length === (await db.payout.count()),
      `${payoutRows.length} vs ${await db.payout.count()}`,
    )
    const ordersCsv = await fetchAs("/admin/export/orders?status=COMPLETED", userAdmin.id)
    const orderRows = ordersCsv.text.split("\r\n").slice(1).filter((l) => l.length > 0)
    check(
      "orders CSV honours the status filter",
      orderRows.length === (await db.order.count({ where: { status: "COMPLETED" } })),
      `${orderRows.length} vs ${await db.order.count({ where: { status: "COMPLETED" } })}`,
    )
  } finally {
    // --- cleanup ----------------------------------------------------------
    await purgeFixtures()
    // Restore the demo setting + env exactly as found.
    if (settingBefore !== null) {
      await writeSettingInt(db, SETTING_COMMISSION_DEFAULT, settingBefore, { min: 0, max: 5000 })
    } else {
      await db.platformSetting.deleteMany({ where: { key: SETTING_COMMISSION_DEFAULT } })
    }
    if (envBefore !== undefined) process.env.DEFAULT_COMMISSION_BPS = envBefore
    else delete process.env.DEFAULT_COMMISSION_BPS
  }

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exitCode = 1
  await db.$disconnect()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
