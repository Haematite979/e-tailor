import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import { AdminRefundPanel } from "@/components/admin/orders/refund-panel"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { ORDER_STATUS_LABELS, ORDER_STATUS_STYLES } from "@/lib/order-status"
import { PRE_DELIVERY_REFUNDABLE as ADMIN_REFUNDABLE } from "@/lib/order-flow"

export const metadata: Metadata = { title: "Order — Admin" }
export const dynamic = "force-dynamic"

const fmtDate = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short" }).format(d) : "—"

/**
 * Admin order detail (Step 15, D-083): read-only context — items, money
 * breakdown (incl. the coupon line), events, milestones, ledger — plus
 * the admin refund panel for pre-delivery paid orders.
 */
export default async function AdminOrderDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  if (id.length < 6 || id.length > 40) notFound()

  const order = await db.order.findUnique({
    where: { id },
    select: {
      id: true,
      number: true,
      status: true,
      currency: true,
      subtotalMinor: true,
      deliveryFeeMinor: true,
      discountMinor: true,
      platformFeeMinor: true,
      totalMinor: true,
      fulfilment: true,
      createdAt: true,
      dueDate: true,
      autoReleaseAt: true,
      coupon: { select: { code: true, percentOff: true, amountOffMinor: true } },
      customer: { select: { id: true, name: true, phone: true, email: true } },
      tailor: { select: { id: true, businessName: true, slug: true, disputeRate: true } },
      items: {
        select: {
          id: true,
          quantity: true,
          priceMinor: true,
          notes: true,
          fabricSource: true,
          listing: { select: { title: true } },
          package: { select: { name: true } },
        },
      },
      events: {
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true, note: true, createdAt: true },
      },
      milestones: {
        orderBy: { createdAt: "asc" },
        select: { id: true, title: true, note: true, createdAt: true, customerApproved: true },
      },
      ledger: {
        orderBy: { createdAt: "asc" },
        select: { id: true, account: true, debitMinor: true, creditMinor: true, memo: true, createdAt: true },
      },
      payments: {
        select: { id: true, kind: true, status: true, amountMinor: true, providerRef: true, createdAt: true },
      },
      dispute: { select: { id: true, status: true } },
    },
  })
  if (!order) notFound()

  const paidDeposit = order.payments.some((p) => p.kind === "ESCROW_DEPOSIT" && p.status === "SUCCESS")
  const escrowHeld = order.ledger
    .filter((l) => l.account === "ESCROW")
    .reduce((sum, l) => sum + l.creditMinor - l.debitMinor, 0)
  const refundable = ADMIN_REFUNDABLE.includes(order.status)

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="tnum font-display text-h2">{order.number}</h1>
          <span className={`rounded-full px-2.5 py-1 text-xs ${ORDER_STATUS_STYLES[order.status]}`}>
            {ORDER_STATUS_LABELS[order.status]}
          </span>
          {order.dispute ? (
            <Link
              href={`/admin/disputes/${order.dispute.id}`}
              className="text-small text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              dispute case →
            </Link>
          ) : null}
        </div>
        <p className="text-body text-muted-foreground">
          {order.customer.name ?? order.customer.phone} →{" "}
          <Link
            href={`/tailors/${order.tailor.slug}`}
            className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {order.tailor.businessName}
          </Link>{" "}
          · placed {fmtDate(order.createdAt)}
          {order.dueDate ? ` · due ${fmtDate(order.dueDate)}` : ""}
        </p>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Money</CardTitle>
            <CardDescription>
              Ledger truth: escrow held {formatMoney(escrowHeld, order.currency)}
              {paidDeposit ? "" : " — no successful deposit"}.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-1 text-small">
            {[
              ["Subtotal", formatMoney(order.subtotalMinor, order.currency)],
              ...(order.discountMinor > 0
                ? [[
                    `Promo ${order.coupon?.code ?? ""} (platform-funded)`,
                    `−${formatMoney(order.discountMinor, order.currency)}`,
                  ]]
                : []),
              ["Delivery", formatMoney(order.deliveryFeeMinor, order.currency)],
              ["Total to escrow", formatMoney(order.totalMinor, order.currency)],
              ...(order.platformFeeMinor > 0
                ? [["Platform fee (frozen at release)", formatMoney(order.platformFeeMinor, order.currency)]]
                : []),
            ].map(([label, value]) => (
              <p key={label} className="flex items-baseline justify-between gap-3">
                <span className="text-muted-foreground">{label}</span>
                <span className="tnum font-medium">{value}</span>
              </p>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Items ({order.items.length})</CardTitle>
            <CardDescription>
              {order.fulfilment.replace(/_/g, " ").toLowerCase()} fulfilment.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-small">
            {order.items.map((item) => (
              <div key={item.id} className="flex flex-col gap-0.5 border-b border-border pb-2 last:border-0 last:pb-0">
                <p className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">
                    {item.quantity}× {item.listing.title}
                    {item.package ? ` (${item.package.name})` : ""}
                  </span>
                  <span className="tnum">{formatMoney(item.priceMinor * item.quantity, order.currency)}</span>
                </p>
                <p className="text-muted-foreground">
                  {item.fabricSource === "CUSTOMER" ? "Customer fabric" : "Tailor fabric"}
                  {item.notes ? ` · “${item.notes}”` : ""}
                </p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {refundable ? (
        <AdminRefundPanel
          orderId={order.id}
          number={order.number}
          heldMinor={escrowHeld}
          currency={order.currency}
        />
      ) : (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Admin refund</CardTitle>
            <CardDescription>
              {order.status === "DELIVERED"
                ? "Delivered — the customer's confirm window (and the dispute path) owns refunds from here."
                : order.status === "DISPUTED"
                  ? "Disputed — rule on this order in the disputes console."
                  : order.status === "REFUNDED"
                    ? "Already refunded."
                    : "Only paid, pre-delivery orders are refundable this way."}
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Ledger ({order.ledger.length} lines)</CardTitle>
            <CardDescription>Append-only journal for this order.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-1 text-small">
            {order.ledger.length === 0 ? (
              <p className="text-muted-foreground">No entries — nothing has moved.</p>
            ) : (
              order.ledger.map((l) => (
                <p key={l.id} className="flex items-baseline justify-between gap-3 border-b border-border pb-1 last:border-0">
                  <span className="min-w-0">
                    <span className="font-mono text-xs">{l.account}</span>{" "}
                    <span className="text-muted-foreground">{l.memo}</span>
                  </span>
                  <span className="tnum shrink-0">
                    {l.debitMinor > 0 ? `DR ${formatMoney(l.debitMinor, order.currency)}` : `CR ${formatMoney(l.creditMinor, order.currency)}`}
                  </span>
                </p>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Events ({order.events.length})</CardTitle>
            <CardDescription>Immutable order log, newest first.</CardDescription>
          </CardHeader>
          <CardContent className="flex max-h-96 flex-col gap-2 overflow-y-auto text-small">
            {order.events.map((e) => (
              <div key={e.id} className="flex flex-col gap-0.5 border-b border-border pb-2 last:border-0 last:pb-0">
                <p className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">{ORDER_STATUS_LABELS[e.status] ?? e.status}</span>
                  <span className="shrink-0 text-muted-foreground">
                    {new Intl.DateTimeFormat("en-NG", { dateStyle: "short", timeStyle: "short" }).format(e.createdAt)}
                  </span>
                </p>
                {e.note ? <p className="text-muted-foreground">{e.note}</p> : null}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {order.milestones.length > 0 ? (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Milestones ({order.milestones.length})</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1 text-small">
            {order.milestones.map((m) => (
              <p key={m.id} className="flex items-baseline justify-between gap-3">
                <span>
                  <span className="font-medium">{m.title}</span>
                  {m.customerApproved === true ? " · approved" : m.customerApproved === false ? " · changes asked" : ""}
                  {m.note ? ` — ${m.note}` : ""}
                </span>
                <span className="shrink-0 text-muted-foreground">{fmtDate(m.createdAt)}</span>
              </p>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  )
}
