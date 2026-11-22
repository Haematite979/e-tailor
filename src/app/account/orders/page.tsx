import type { Metadata } from "next"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { requireUser } from "@/lib/rbac"
import { ORDER_STATUS_STYLES, orderStatusBadge } from "@/lib/order-status"
import { HugeiconsIcon } from "@hugeicons/react"
import { ShoppingBag01Icon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "My orders" }

/**
 * Customer order list (Step 8 minimum: what the checkout produces).
 * Quotes, milestones and chat land on the detail route with Step 10.
 */
export default async function OrdersPage() {
  const user = await requireUser("/account/orders")

  const orders = await db.order.findMany({
    where: { customerId: user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      number: true,
      status: true,
      totalMinor: true,
      currency: true,
      createdAt: true,
      tailor: { select: { businessName: true, slug: true } },
      _count: { select: { items: true } },
    },
  })

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">My orders</h1>
        <p className="text-body text-muted-foreground">
          Requests you've placed, escrow payments and deliveries — all in
          one place.
        </p>
      </header>

      {orders.length === 0 ? (
        <div className="flex flex-col items-center gap-5 rounded-lg border border-dashed border-border bg-surface px-6 py-16 text-center">
          <span className="flex size-16 items-center justify-center rounded-full bg-surface-2 text-muted-foreground">
            <HugeiconsIcon icon={ShoppingBag01Icon} className="size-7" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <p className="font-display text-h3">No orders yet</p>
            <p className="text-body text-muted-foreground">
              When you check out, the order and its progress show up here.
            </p>
          </div>
          <Button asChild>
            <Link href="/search">Browse services</Link>
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {orders.map((order) => (
            <li key={order.id}>
              <Link
                href={`/account/orders/${order.id}`}
                className="pressable block rounded-lg border border-border bg-surface transition-colors duration-150 ease-out hover:bg-accent/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <Card className="border-0 shadow-none">
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
                    <div className="flex min-w-0 flex-col gap-1">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="tnum font-display text-h3">{order.number}</span>
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${ORDER_STATUS_STYLES[order.status] ?? ""}`}
                        >
                          {orderStatusBadge(order.status)}
                        </span>
                      </p>
                      <p className="text-small text-muted-foreground">
                        {order.tailor.businessName} · {order._count.items} service
                        {order._count.items === 1 ? "" : "s"} ·{" "}
                        {new Intl.DateTimeFormat("en-NG", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        }).format(order.createdAt)}
                      </p>
                    </div>
                    <p className="tnum font-display text-h3 font-semibold text-foreground">
                      {formatMoney(order.totalMinor, order.currency)}
                    </p>
                  </CardContent>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <p className="text-small text-muted-foreground">
        <Badge variant="outline" aria-hidden="true">
          tip
        </Badge>{" "}
        Order a size for someone else? Save a measurement profile first —
        checkout prefills from it.
      </p>
    </div>
  )
}
