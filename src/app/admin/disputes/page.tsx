import type { Metadata } from "next"
import Link from "next/link"
import type { Prisma } from "@prisma/client"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { orderEscrowHeldMinor } from "@/lib/ledger"
import { resolutionLabel } from "@/lib/disputes"
import type { DisputeResolution } from "@/lib/types"
import { HugeiconsIcon } from "@hugeicons/react"
import { BalanceScaleIcon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Disputes console" }

/**
 * Admin disputes console (Step 14, spec 3.12). Active cases first,
 * oldest first (age matters — escrow is frozen while a case waits);
 * resolved cases follow for context. The escrow amount shown per row is
 * LEDGER truth (orderEscrowHeldMinor), never the order row.
 */
const STATUS_FILTERS = [
  { key: "ACTIVE", label: "Active" },
  { key: "OPEN", label: "Open" },
  { key: "TAILOR_RESPONDED", label: "Responded" },
  { key: "UNDER_REVIEW", label: "Under review" },
  { key: "RESOLVED", label: "Resolved" },
] as const

const STATUS_STYLES: Record<string, string> = {
  OPEN: "bg-warning/10 text-warning",
  TAILOR_RESPONDED: "bg-info/10 text-info",
  UNDER_REVIEW: "bg-info/10 text-info",
  RESOLVED: "bg-success/10 text-success",
}

export default async function AdminDisputesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>
}) {
  const sp = await searchParams
  const filter = STATUS_FILTERS.some((f) => f.key === sp.status) ? sp.status! : "ACTIVE"

  const where: Prisma.DisputeWhereInput =
    filter === "ACTIVE"
      ? { status: { in: ["OPEN", "TAILOR_RESPONDED", "UNDER_REVIEW"] } }
      : { status: filter as Prisma.EnumDisputeStatusFilter["equals"] }

  // Active oldest-first (frozen escrow ages); resolved newest-first.
  const order: Prisma.DisputeOrderByWithRelationInput =
    filter === "RESOLVED" ? { resolvedAt: "desc" } : { createdAt: "asc" }

  const disputes = await db.dispute.findMany({
    where,
    orderBy: order,
    take: 100,
    select: {
      id: true,
      status: true,
      reason: true,
      createdAt: true,
      resolution: true,
      refundMinor: true,
      order: {
        select: {
          id: true,
          number: true,
          currency: true,
          totalMinor: true,
          customer: { select: { name: true, phone: true } },
          tailor: { select: { businessName: true } },
        },
      },
    },
  })

  const withHeld = await Promise.all(
    disputes.map(async (d) => ({ ...d, heldMinor: await orderEscrowHeldMinor(d.order.id) })),
  )

  const counts = await db.dispute.groupBy({ by: ["status"], _count: { _all: true } })
  const countOf = (k: string) => counts.find((c) => c.status === k)?._count._all ?? 0
  const activeCount = countOf("OPEN") + countOf("TAILOR_RESPONDED") + countOf("UNDER_REVIEW")

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-h2">Disputes console</h1>
          <p className="text-body text-muted-foreground">
            {activeCount === 0
              ? "No active disputes — every escrow is flowing."
              : `${activeCount} active case${activeCount === 1 ? "" : "s"} — escrow frozen while they wait.`}
          </p>
        </div>
        <Badge variant="outline" className="gap-1.5">
          <HugeiconsIcon icon={BalanceScaleIcon} className="size-3.5" aria-hidden="true" />
          Ledger-truth amounts
        </Badge>
      </header>

      <nav aria-label="Filter disputes" className="flex flex-wrap gap-2">
        {STATUS_FILTERS.map((f) => {
          const count =
            f.key === "ACTIVE" ? activeCount : countOf(f.key)
          const active = filter === f.key
          return (
            <Link
              key={f.key}
              href={f.key === "ACTIVE" ? "/admin/disputes" : `/admin/disputes?status=${f.key}`}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-small font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                active
                  ? "border-accent bg-accent text-accent-contrast"
                  : "border-border text-muted-foreground hover:bg-surface-hover"
              }`}
            >
              {f.label}
              <span className="tnum text-xs opacity-80">{count}</span>
            </Link>
          )
        })}
      </nav>

      {withHeld.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <HugeiconsIcon icon={BalanceScaleIcon} className="size-10 text-muted-foreground" aria-hidden="true" />
            <p className="text-body text-muted-foreground">
              {filter === "RESOLVED"
                ? "No resolved cases yet."
                : "When a customer opens a dispute, it lands here with both sides of the story."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {withHeld.map((d) => {
            const ageDays = Math.floor((Date.now() - d.createdAt.getTime()) / 86_400_000)
            const customer = d.order.customer.name ?? d.order.customer.phone ?? "Customer"
            return (
              <li key={d.id}>
                <Link
                  href={`/admin/disputes/${d.id}`}
                  className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <Card className="transition-colors duration-150 hover:border-primary/50">
                    <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
                      <div className="flex min-w-0 flex-col gap-1">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="tnum text-body font-semibold text-foreground">
                            {d.order.number}
                          </span>
                          <span
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLES[d.status] ?? ""}`}
                          >
                            {d.status === "RESOLVED" && d.resolution
                              ? resolutionLabel(d.resolution as DisputeResolution)
                              : d.status.replace("_", " ")}
                          </span>
                        </p>
                        <p className="truncate text-small text-muted-foreground">
                          {customer} → {d.order.tailor.businessName} · {d.reason.slice(0, 90)}
                          {d.reason.length > 90 ? "…" : ""}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Opened {d.createdAt.toLocaleDateString("en-NG", {
                            day: "numeric",
                            month: "short",
                          })}{" "}
                          · {ageDays === 0 ? "today" : `${ageDays}d old`}
                        </p>
                      </div>
                      <div className="flex items-center gap-4">
                        <div className="text-right">
                          <p className="text-small text-muted-foreground">Escrow</p>
                          <p className="tnum text-small font-semibold text-foreground">
                            {formatMoney(d.heldMinor, d.order.currency)}
                          </p>
                        </div>
                        <Button asChild size="sm" variant="secondary">
                          <span>Review case</span>
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
