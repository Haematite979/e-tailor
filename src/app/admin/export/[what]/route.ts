/**
 * Admin CSV exports (Step 15, D-085, spec 3.12 "Escrow and payout
 * reconciliation reports; CSV export" + build order "CSV exports").
 *
 * Same discipline as the tailor statements (D-069): one computation
 * feeds the page and the file, so the numbers can never disagree. The
 * ledger export sums to the same account balances the console shows —
 * the whole point of a reconciliation file.
 *
 * GET /admin/export/ledger[?account=ESCROW]
 * GET /admin/export/payouts[?status=FAILED]
 * GET /admin/export/orders[?status=...]
 */
import { NextResponse } from "next/server"

import { db } from "@/lib/db"
import { getCurrentUser, hasRole } from "@/lib/rbac"
import { csvCell } from "@/lib/statement"
import type { LedgerAccount } from "@/lib/types"
import type { OrderStatus, PayoutStatus } from "@prisma/client"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function csvResponse(rows: (string | number | null)[][], filename: string): NextResponse {
  const body = rows.map((row) => row.map(csvCell).join(",")).join("\r\n")
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  })
}

function stamp(): string {
  return new Date().toISOString().slice(0, 10)
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ what: string }> },
) {
  const user = await getCurrentUser()
  if (!user || !hasRole(user, "ADMIN")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }

  const { what } = await params
  const url = new URL(request.url)
  const account = url.searchParams.get("account")
  const status = url.searchParams.get("status")

  if (what === "ledger") {
    const where = account ? { account: account as LedgerAccount } : {}
    const entries = await db.ledgerEntry.findMany({
      where,
      orderBy: { createdAt: "asc" },
      select: {
        createdAt: true,
        account: true,
        debitMinor: true,
        creditMinor: true,
        memo: true,
        orderId: true,
        payoutId: true,
      },
    })
    const rows: (string | number | null)[][] = [
      ["created_at", "account", "debit_minor", "credit_minor", "memo", "order_id", "payout_id"],
      ...entries.map((e) => [
        e.createdAt.toISOString(),
        e.account,
        e.debitMinor,
        e.creditMinor,
        e.memo,
        e.orderId,
        e.payoutId,
      ]),
      // Reconciliation footer: per-account sums + the global invariant.
      ["", "", "", "", "", "", ""],
      [
        "CHECK",
        "total_debits",
        entries.reduce((s, e) => s + e.debitMinor, 0),
        "total_credits",
        entries.reduce((s, e) => s + e.creditMinor, 0),
        "balanced",
        entries.reduce((s, e) => s + e.debitMinor, 0) ===
          entries.reduce((s, e) => s + e.creditMinor, 0)
          ? "yes"
          : "NO",
      ],
    ]
    return csvResponse(rows, `e-tailor-ledger-${account ? `${account.toLowerCase()}-` : ""}${stamp()}.csv`)
  }

  if (what === "payouts") {
    const where = status ? { status: status as PayoutStatus } : {}
    const payouts = await db.payout.findMany({
      where,
      orderBy: { createdAt: "asc" },
      select: {
        createdAt: true,
        processedAt: true,
        status: true,
        amountMinor: true,
        currency: true,
        provider: true,
        providerRef: true,
        attempts: true,
        reason: true,
        bankCode: true,
        accountNumberLast4: true,
        tailor: { select: { businessName: true, slug: true } },
      },
    })
    const rows: (string | number | null)[][] = [
      [
        "created_at",
        "processed_at",
        "status",
        "amount_minor",
        "currency",
        "provider",
        "reference",
        "attempts",
        "reason",
        "bank_code",
        "account_last4",
        "tailor",
        "tailor_slug",
      ],
      ...payouts.map((p) => [
        p.createdAt.toISOString(),
        p.processedAt?.toISOString() ?? "",
        p.status,
        p.amountMinor,
        p.currency,
        p.provider,
        p.providerRef,
        p.attempts,
        p.reason,
        p.bankCode,
        p.accountNumberLast4,
        p.tailor.businessName,
        p.tailor.slug,
      ]),
    ]
    return csvResponse(rows, `e-tailor-payouts-${status ? `${status.toLowerCase()}-` : ""}${stamp()}.csv`)
  }

  if (what === "orders") {
    const where = status ? { status: status as OrderStatus } : {}
    const orders = await db.order.findMany({
      where,
      orderBy: { createdAt: "asc" },
      select: {
        number: true,
        createdAt: true,
        status: true,
        currency: true,
        subtotalMinor: true,
        deliveryFeeMinor: true,
        discountMinor: true,
        platformFeeMinor: true,
        totalMinor: true,
        dueDate: true,
        customer: { select: { name: true, phone: true } },
        tailor: { select: { businessName: true, slug: true } },
        coupon: { select: { code: true } },
      },
    })
    const rows: (string | number | null)[][] = [
      [
        "number",
        "created_at",
        "status",
        "customer",
        "customer_phone",
        "tailor",
        "tailor_slug",
        "subtotal_minor",
        "delivery_fee_minor",
        "discount_minor",
        "coupon_code",
        "platform_fee_minor",
        "total_minor",
        "currency",
        "due_at",
      ],
      ...orders.map((o) => [
        o.number,
        o.createdAt.toISOString(),
        o.status,
        o.customer.name,
        o.customer.phone,
        o.tailor.businessName,
        o.tailor.slug,
        o.subtotalMinor,
        o.deliveryFeeMinor,
        o.discountMinor,
        o.coupon?.code ?? "",
        o.platformFeeMinor,
        o.totalMinor,
        o.currency,
        o.dueDate?.toISOString() ?? "",
      ]),
    ]
    return csvResponse(rows, `e-tailor-orders-${status ? `${status.toLowerCase()}-` : ""}${stamp()}.csv`)
  }

  return NextResponse.json({ error: "unknown export" }, { status: 404 })
}
