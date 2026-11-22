import type { Metadata } from "next"
import Link from "next/link"
import type { OrderStatus } from "@prisma/client"

import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { ORDER_STATUS_STYLES, orderStatusBadge } from "@/lib/order-status"
import { requireUser } from "@/lib/rbac"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { HugeiconsIcon } from "@hugeicons/react"
import { InboxIcon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Orders — studio" }

/**
 * Order board (Step 10, spec Section 2: "request inbox, kanban by status,
 * table view"). v1 is the table with status filter chips; the kanban view
 * is a later polish pass. Rows are scoped structurally to this tailor.
 */
const FILTERS: { key: string; label: string; statuses: OrderStatus[] }[] = [
  { key: "inbox", label: "Waiting on you", statuses: ["REQUESTED", "QUOTED"] },
  { key: "active", label: "Jobs in progress", statuses: ["ACCEPTED", "PAID_ESCROW", "IN_PROGRESS", "READY_FOR_FITTING", "ADJUSTMENTS"] },
  { key: "handover", label: "Ready / delivered", statuses: ["READY_FOR_DELIVERY", "DELIVERED"] },
  { key: "done", label: "Completed", statuses: ["COMPLETED", "REFUNDED", "CANCELLED"] },
  { key: "all", label: "All", statuses: [] },
]

export default async function StudioOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ f?: string }>
}) {
  const user = await requireUser("/studio/orders")
  const sp = await searchParams
  const filter = FILTERS.find((f) => f.key === sp.f) ?? FILTERS[0]

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true },
  })
  if (!tailor) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-16 text-center sm:px-6">
        <h1 className="font-display text-h3">Studio not set up yet</h1>
        <p className="mt-2 text-body text-muted-foreground">
          Finish the onboarding wizard to start receiving orders.
        </p>
      </div>
    )
  }

  const [orders, counts] = await Promise.all([
    db.order.findMany({
      where: {
        tailorId: tailor.id,
        status: { in: filter.statuses.length ? filter.statuses : undefined },
      },
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: {
        id: true,
        number: true,
        status: true,
        totalMinor: true,
        currency: true,
        dueDate: true,
        customer: { select: { name: true, phone: true } },
        _count: { select: { items: true } },
      },
    }),
    db.order.groupBy({
      by: ["status"],
      where: { tailorId: tailor.id },
      _count: { _all: true },
    }),
  ])
  const countFor = (s: OrderStatus) => counts.find((c) => c.status === s)?._count._all ?? 0

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Orders</h1>
        <p className="text-body text-muted-foreground">
          Requests, jobs in progress and hand-overs — newest activity first.
        </p>
      </header>

      <nav aria-label="Filter orders" className="flex flex-wrap gap-2">
        {FILTERS.map((f) => {
          const active = f.key === filter.key
          const n =
            f.key === "all"
              ? counts.reduce((s, c) => s + c._count._all, 0)
              : f.statuses.reduce((s, st) => s + countFor(st), 0)
          return (
            <Link
              key={f.key}
              href={f.key === "inbox" ? "/studio/orders" : `/studio/orders?f=${f.key}`}
              aria-current={active ? "page" : undefined}
              className={`flex h-9 items-center gap-2 rounded-full border px-4 text-small font-medium transition-colors duration-150 ease-out ${
                active
                  ? "border-accent bg-accent text-accent-foreground"
                  : "border-border bg-surface text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              }`}
            >
              {f.label}
              <span className={`tnum rounded-full px-1.5 text-xs ${active ? "bg-black/15" : "bg-surface-2"}`}>
                {n}
              </span>
            </Link>
          )
        })}
      </nav>

      {orders.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border bg-surface p-12 text-center">
          <HugeiconsIcon icon={InboxIcon} className="size-8 text-muted-foreground" aria-hidden="true" />
          <p className="font-medium text-foreground">Nothing here yet</p>
          <p className="max-w-sm text-small text-muted-foreground">
            New requests land in this inbox. Customers find you through search
            and your storefront — keep your listings active to stay visible.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Due</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((order) => (
                <TableRow key={order.id}>
                  <TableCell>
                    <Link
                      href={`/studio/orders/${order.id}`}
                      className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <span className="tnum">{order.number}</span>
                      <span className="ml-2 text-small text-muted-foreground">
                        {order._count.items} item{order._count.items === 1 ? "" : "s"}
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell className="text-small">
                    {order.customer.name ?? order.customer.phone ?? "Customer"}
                  </TableCell>
                  <TableCell>
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${ORDER_STATUS_STYLES[order.status] ?? ""}`}
                    >
                      {orderStatusBadge(order.status)}
                    </span>
                  </TableCell>
                  <TableCell className="tnum text-right text-small font-semibold">
                    {formatMoney(order.totalMinor, order.currency)}
                  </TableCell>
                  <TableCell className="text-small text-muted-foreground">
                    {order.dueDate
                      ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(order.dueDate)
                      : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
