import type { Metadata } from "next"
import Link from "next/link"

import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ci, db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { ORDER_STATUS_LABELS, ORDER_STATUS_STYLES } from "@/lib/order-status"
import type { OrderStatus } from "@prisma/client"

export const metadata: Metadata = { title: "Orders — Admin" }
export const dynamic = "force-dynamic"

const STATUS_TABS: (OrderStatus | "ALL")[] = [
  "ALL",
  "PAID_ESCROW",
  "IN_PROGRESS",
  "READY_FOR_FITTING",
  "ADJUSTMENTS",
  "READY_FOR_DELIVERY",
  "DELIVERED",
  "DISPUTED",
  "COMPLETED",
  "REFUNDED",
  "CANCELLED",
]

/**
 * Admin orders console (Step 15, D-083): every order, filterable by
 * status, searchable by number/customer/business, newest first. The row
 * links into the read-only detail with the admin refund panel.
 */
export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; q?: string }>
}) {
  const sp = await searchParams
  const status =
    typeof sp.status === "string" && (STATUS_TABS as string[]).includes(sp.status)
      ? (sp.status as OrderStatus | "ALL")
      : "ALL"
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 60) : ""

  const where = {
    ...(status !== "ALL" ? { status } : {}),
    ...(q
      ? {
          OR: [
            { number: { contains: q, ...ci() } },
            { customer: { name: { contains: q, ...ci() } } },
            { customer: { phone: { contains: q, ...ci() } } },
            { tailor: { businessName: { contains: q, ...ci() } } },
          ],
        }
      : {}),
  }

  const [orders, counts] = await Promise.all([
    db.order.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        number: true,
        status: true,
        totalMinor: true,
        discountMinor: true,
        currency: true,
        createdAt: true,
        dueDate: true,
        customer: { select: { name: true, phone: true } },
        tailor: { select: { businessName: true } },
        _count: { select: { items: true } },
      },
    }),
    db.order.groupBy({ by: ["status"], _count: { _all: true } }),
  ])

  const countFor = (s: OrderStatus | "ALL") =>
    s === "ALL"
      ? counts.reduce((sum, c) => sum + c._count._all, 0)
      : counts.find((c) => c.status === s)?._count._all ?? 0

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Orders</h1>
        <p className="text-body text-muted-foreground">
          Every order with its escrow total. Refunds (pre-delivery) live on
          the order page.
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        {STATUS_TABS.map((s) => {
          const active = status === s
          const href = `/admin/orders${s === "ALL" ? "" : `?status=${s}`}`
          return (
            <Link
              key={s}
              href={href}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-small focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                active
                  ? "border-accent bg-accent text-accent-contrast"
                  : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {s === "ALL" ? "All" : ORDER_STATUS_LABELS[s]}
              <span className="tnum font-semibold">{countFor(s)}</span>
            </Link>
          )
        })}
      </div>

      <form action="/admin/orders" method="get" className="flex gap-2">
        {status !== "ALL" ? <input type="hidden" name="status" value={status} /> : null}
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Order number, customer, phone or studio…"
          aria-label="Search orders"
          className="h-9 flex-1 rounded-md border border-border bg-surface px-3 text-small text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        />
        <button
          type="submit"
          className="h-9 rounded-md border border-border px-3 text-small font-medium text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Search
        </button>
      </form>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>{orders.length} shown</CardTitle>
          <CardDescription>Newest first, max 50 — narrow with the filters above.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {orders.length === 0 ? (
            <p className="py-6 text-center text-small text-muted-foreground">No orders match.</p>
          ) : (
            orders.map((o) => (
              <Link
                key={o.id}
                href={`/admin/orders/${o.id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-sm py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <p className="flex items-center gap-2 text-small font-medium text-foreground">
                    <span className="tnum">{o.number}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${ORDER_STATUS_STYLES[o.status]}`}>
                      {ORDER_STATUS_LABELS[o.status]}
                    </span>
                    {o.discountMinor > 0 ? (
                      <Badge variant="outline" className="text-xs">promo</Badge>
                    ) : null}
                  </p>
                  <p className="truncate text-small text-muted-foreground">
                    {o.customer.name ?? o.customer.phone ?? "customer"} → {o.tailor.businessName} ·{" "}
                    {o._count.items} item{o._count.items === 1 ? "" : "s"} ·{" "}
                    {new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(o.createdAt)}
                  </p>
                </div>
                <p className="tnum text-small font-medium text-foreground">
                  {formatMoney(o.totalMinor, o.currency)}
                </p>
              </Link>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}
