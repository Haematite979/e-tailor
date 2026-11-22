import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { orderEscrowHeldMinor } from "@/lib/ledger"
import { resolveCommissionBpsTx } from "@/lib/payments"
import { DisputeCard, loadDisputeForOrder } from "@/components/disputes/dispute-card"
import { RulingPanel } from "@/components/admin/disputes/ruling-panel"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft02Icon, Coins01Icon, UserIcon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Dispute case" }

/**
 * Admin dispute detail (Step 14, spec 3.12): the full picture in one
 * scroll — order context, ledger-truth escrow, both parties, the shared
 * evidence thread, and the ruling panel. The /admin layout already
 * enforced the ADMIN role against the database.
 */
export default async function AdminDisputeDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const row = await db.dispute.findUnique({
    where: { id },
    select: {
      id: true,
      orderId: true,
      order: {
        select: {
          id: true,
          number: true,
          status: true,
          subtotalMinor: true,
          totalMinor: true,
          currency: true,
          dueDate: true,
          createdAt: true,
          customer: { select: { name: true, phone: true, email: true } },
          tailor: {
            select: {
              businessName: true,
              slug: true,
              commissionBps: true,
              disputeRate: true,
              user: { select: { name: true, phone: true, email: true } },
            },
          },
          items: {
            select: {
              id: true,
              quantity: true,
              listing: { select: { title: true } },
              package: { select: { name: true } },
            },
          },
        },
      },
    },
  })
  if (!row) notFound()

  const [dispute, heldMinor] = await Promise.all([
    loadDisputeForOrder(row.orderId),
    orderEscrowHeldMinor(row.orderId),
  ])
  if (!dispute) notFound() // a dispute row always has a thread head

  const bps = await resolveCommissionBpsTx(db, row.order.tailor.commissionBps)
  const active = dispute.status !== "RESOLVED"

  return (
    <div className="mx-auto flex w-full max-w-[1100px] flex-col gap-6 px-4 py-10 sm:px-6">
      <p className="text-small text-muted-foreground">
        <Link
          href="/admin/disputes"
          className="flex items-center gap-1.5 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <HugeiconsIcon icon={ArrowLeft02Icon} className="size-3.5" aria-hidden="true" /> All disputes
        </Link>
      </p>

      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="tnum font-display text-h2">{row.order.number}</h1>
          <p className="text-body text-muted-foreground">
            Dispute case ·{" "}
            <Link
              href={`/account/orders/${row.order.id}`}
              className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              customer order view
            </Link>{" "}
            ·{" "}
            <Link
              href={`/studio/orders/${row.order.id}`}
              className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              studio order view
            </Link>
          </p>
        </div>
        <Badge variant="outline" className="gap-1.5">
          <HugeiconsIcon icon={Coins01Icon} className="size-3.5" aria-hidden="true" />
          Escrow held: {formatMoney(heldMinor, row.order.currency)}
        </Badge>
      </header>

      {/* ── Case context ─────────────────────────────────────────── */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="flex items-center gap-2 font-display text-h3">
              <HugeiconsIcon icon={UserIcon} className="size-5 text-muted-foreground" aria-hidden="true" />
              The two sides
            </h2>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-0.5">
                <p className="text-small font-medium text-foreground">
                  Customer — {row.order.customer.name ?? row.order.customer.phone}
                </p>
                <p className="text-xs text-muted-foreground">
                  {row.order.customer.phone ?? "no phone"} · {row.order.customer.email ?? "no email"}
                </p>
              </div>
              <div className="flex flex-col gap-0.5">
                <p className="text-small font-medium text-foreground">
                  Tailor —{" "}
                  <Link
                    href={`/tailors/${row.order.tailor.slug}`}
                    className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {row.order.tailor.businessName}
                  </Link>
                </p>
                <p className="text-xs text-muted-foreground">
                  {row.order.tailor.user.name ?? row.order.tailor.user.phone} · dispute rate{" "}
                  {row.order.tailor.disputeRate != null
                    ? `${Math.round(row.order.tailor.disputeRate * 100)}%`
                    : "n/a"}{" "}
                  · commission {bps / 100}%
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex flex-col gap-2 p-4 sm:p-6">
            <h2 className="font-display text-h3">The order</h2>
            <ul className="flex flex-col gap-1 text-small text-muted-foreground">
              {row.order.items.map((item) => (
                <li key={item.id} className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-foreground">
                    {item.listing.title}
                    {item.package ? ` — ${item.package.name}` : ""} × {item.quantity}
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-1 flex flex-col gap-0.5 border-t border-border pt-3 text-small">
              <p className="flex justify-between gap-3">
                <span className="text-muted-foreground">Order total</span>
                <span className="tnum font-medium text-foreground">
                  {formatMoney(row.order.totalMinor, row.order.currency)}
                </span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-muted-foreground">Commission base (subtotal)</span>
                <span className="tnum font-medium text-foreground">
                  {formatMoney(row.order.subtotalMinor, row.order.currency)}
                </span>
              </p>
              <p className="flex justify-between gap-3">
                <span className="text-muted-foreground">Placed</span>
                <span className="font-medium text-foreground">
                  {row.order.createdAt.toLocaleDateString("en-NG", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                  {row.order.dueDate
                    ? ` · due ${row.order.dueDate.toLocaleDateString("en-NG", {
                        day: "numeric",
                        month: "short",
                      })}`
                    : ""}
                </span>
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* ── The evidence thread (shared component, platform role) ── */}
      <DisputeCard dispute={dispute} viewerRole="ADMIN" />

      {/* ── The ruling ───────────────────────────────────────────── */}
      <Card className={active ? "border-accent/50" : undefined}>
        <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
          <div>
            <h2 className="font-display text-h3">Ruling</h2>
            <p className="text-small text-muted-foreground">
              {active
                ? "Full refund, partial refund, rework, or release. The money moves exactly once — hold-to-confirm below."
                : "This case has been ruled. The journals below the surface are immutable — corrections happen through new entries, never edits."}
            </p>
          </div>
          <RulingPanel
            disputeId={dispute.id}
            active={active}
            status={dispute.status as "OPEN" | "TAILOR_RESPONDED" | "UNDER_REVIEW"}
            heldMinor={heldMinor}
            subtotalMinor={row.order.subtotalMinor}
            currency={row.order.currency}
            commissionBps={bps}
          />
        </CardContent>
      </Card>
    </div>
  )
}
