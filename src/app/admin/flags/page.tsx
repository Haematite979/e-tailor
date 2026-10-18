import type { Metadata } from "next"
import Link from "next/link"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"

export const metadata: Metadata = { title: "Flags — Admin" }
export const dynamic = "force-dynamic"

/**
 * Fraud-signal console (Step 15, D-082, spec 3.12 "fraud flags (repeat
 * refunds, off-platform leakage, duplicate accounts)").
 *
 * v1 signals, all derived from existing rows:
 * - off-platform leakage: the chat.leakage_suspected audit feed (D-054)
 * - repeat refunds, BOTH readings: refund-prone studios (service risk)
 *   and refund-heavy customers (abuse risk) — ≥2 refunded orders each
 * - duplicate accounts: unique phone/email constraints already kill the
 *   trivial case; device/IP fingerprinting is a real-volume problem,
 *   deferred (D-082)
 */
export default async function AdminFlagsPage() {
  const [leakage, refundedOrders] = await Promise.all([
    db.auditLog.findMany({
      where: { action: "chat.leakage_suspected" },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: {
        id: true,
        createdAt: true,
        target: true,
        meta: true,
        actor: { select: { name: true, phone: true } },
      },
    }),
    db.order.findMany({
      where: { status: "REFUNDED" },
      select: {
        id: true,
        number: true,
        totalMinor: true,
        currency: true,
        tailor: { select: { id: true, businessName: true, slug: true, disputeRate: true } },
        customer: { select: { id: true, name: true, phone: true } },
      },
    }),
  ])

  // Group in JS at demo scale — the ≥2 threshold reads clearly and the
  // query stays a plain index scan (a Prisma `having` on _count is
  // shape-hostile across versions; revisit at real volume).
  const byTailor = new Map<string, typeof refundedOrders>()
  const byCustomer = new Map<string, typeof refundedOrders>()
  for (const o of refundedOrders) {
    const t = byTailor.get(o.tailor.id) ?? []
    t.push(o)
    byTailor.set(o.tailor.id, t)
    const c = byCustomer.get(o.customer.id) ?? []
    c.push(o)
    byCustomer.set(o.customer.id, c)
  }
  const flaggedTailors = [...byTailor.entries()].filter(([_, os]) => os.length >= 2)
  const flaggedCustomers = [...byCustomer.entries()].filter(([_, os]) => os.length >= 2)

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Fraud signals</h1>
        <p className="text-body text-muted-foreground">
          Leakage nudges from pre-payment chat, refund-heavy studios and
          customers. Signals, not verdicts — every row links to the source.
        </p>
      </header>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>Off-platform leakage — {leakage.length} event{leakage.length === 1 ? "" : "s"}</CardTitle>
          <CardDescription>
            Phone numbers, emails or links detected in pre-payment chat (the
            message still sent; this is the paper trail, D-054).
          </CardDescription>
        </CardHeader>
        <CardContent className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto">
          {leakage.length === 0 ? (
            <p className="py-6 text-center text-small text-muted-foreground">
              No leakage events — clean chats.
            </p>
          ) : (
            leakage.map((l) => {
              const meta = (l.meta ?? {}) as { kind?: string; orderStatus?: string; prePayment?: boolean }
              return (
                <p key={l.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2 text-small">
                  <span className="min-w-0">
                    <span className="font-medium">{l.actor.name ?? l.actor.phone ?? "a user"}</span>{" "}
                    <span className="text-muted-foreground">
                      shared a {meta.kind ?? "contact"} in {meta.orderStatus ?? "chat"}
                    </span>
                  </span>
                  <span className="shrink-0 text-muted-foreground">
                    {new Intl.DateTimeFormat("en-NG", { dateStyle: "short", timeStyle: "short" }).format(l.createdAt)}
                  </span>
                </p>
              )
            })
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Refund-heavy studios</CardTitle>
            <CardDescription>2+ refunded orders — service risk pattern.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col divide-y divide-border">
            {flaggedTailors.length === 0 ? (
              <p className="py-4 text-center text-small text-muted-foreground">None.</p>
            ) : (
              flaggedTailors.map(([tailorId, orders]) => {
                const tailor = orders[0].tailor
                const total = orders.reduce((s, o) => s + o.totalMinor, 0)
                return (
                  <div key={tailorId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-small">
                    <Link
                      href={`/tailors/${tailor.slug}`}
                      className="font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {tailor.businessName}
                    </Link>
                    <span className="text-muted-foreground">
                      {orders.length} refund{orders.length === 1 ? "" : "s"} · {formatMoney(total)} returned
                      {tailor.disputeRate !== null ? ` · dispute rate ${(tailor.disputeRate * 100).toFixed(0)}%` : ""}
                    </span>
                  </div>
                )
              })
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Refund-heavy customers</CardTitle>
            <CardDescription>2+ refunded orders — abuse-risk pattern.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col divide-y divide-border">
            {flaggedCustomers.length === 0 ? (
              <p className="py-4 text-center text-small text-muted-foreground">None.</p>
            ) : (
              flaggedCustomers.map(([customerId, orders]) => {
                const customer = orders[0].customer
                const total = orders.reduce((s, o) => s + o.totalMinor, 0)
                return (
                  <div key={customerId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-small">
                    <span className="font-medium">{customer.name ?? customer.phone}</span>
                    <span className="text-muted-foreground">
                      {orders.length} refund{orders.length === 1 ? "" : "s"} · {formatMoney(total)} returned
                    </span>
                  </div>
                )
              })
            )}
          </CardContent>
        </Card>
      </div>

      <p className="text-small text-muted-foreground">
        Duplicate-account detection (device/IP fingerprinting) is deferred to
        real volume — unique phone/email constraints already cover the
        trivial case (D-082).
      </p>
    </div>
  )
}
