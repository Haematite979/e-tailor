import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import type { OrderStatus } from "@prisma/client"

import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { ORDER_STATUS_STYLES, orderStatusBadge } from "@/lib/order-status"
import { requireUser } from "@/lib/rbac"
import { measurementInfo } from "@/lib/catalog"
import { signChatUrl, signMilestoneUrl } from "@/lib/storage"
import { autoreleaseHours } from "@/lib/order-flow"
import { Card, CardContent } from "@/components/ui/card"
import { OrderChatCard } from "@/components/chat/order-chat-card"
import { DisputeCard, loadDisputeForOrder } from "@/components/disputes/dispute-card"
import type { ChatMessageDTO } from "@/app/actions/chat"
import { RespondPanel } from "@/components/studio/orders/respond-panel"
import { MilestoneForm } from "@/components/studio/orders/milestone-form"
import { DeliverPanel, StepButton } from "@/components/studio/orders/flow-buttons"

export const metadata: Metadata = { title: "Order — studio" }

/**
 * The tailor's order workspace (Step 10, spec Section 2: "customer
 * measurements, reference images, quote/counter-offer, milestones,
 * deliver"). Ownership is structural — tailorId in the WHERE clause — and
 * every action panel is status-gated so only the legal next moves render.
 */
export default async function StudioOrderPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const user = await requireUser(`/studio/orders/${id}`)

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true, maxConcurrentJobs: true },
  })

  const order = tailor
    ? await db.order.findFirst({
        where: { id, tailorId: tailor.id },
        select: {
          id: true,
          number: true,
          status: true,
          subtotalMinor: true,
          deliveryFeeMinor: true,
          totalMinor: true,
          platformFeeMinor: true,
          currency: true,
          fulfilment: true,
          dueDate: true,
          autoReleaseAt: true,
          createdAt: true,
          measurementSnapshot: true,
          customer: { select: { name: true, phone: true } },
          deliveryAddress: { select: { line1: true, city: true, state: true } },
          items: {
            orderBy: { id: "asc" },
            select: {
              id: true,
              quantity: true,
              priceMinor: true,
              notes: true,
              fabricSource: true,
              refImages: true,
              addonsSnapshot: true,
              listing: { select: { title: true, slug: true, revisionsIncluded: true, turnaroundDays: true } },
              package: { select: { name: true } },
            },
          },
          milestones: { orderBy: { createdAt: "asc" }, select: { id: true, title: true, note: true, photos: true, createdAt: true } },
          events: { orderBy: { createdAt: "asc" }, select: { id: true, status: true, note: true, createdAt: true } },
          payments: { where: { status: "SUCCESS", kind: "ESCROW_DEPOSIT" }, select: { id: true } },
        },
      })
    : null
  if (!order) notFound()

  // Step 11: the order chat thread, if one exists. Reading by the
  // orderId unique is safe — this page already proved this studio owns
  // the order, so the conversation (customer ↔ this studio) is theirs.
  const chat = await db.conversation.findUnique({
    where: { orderId: order.id },
    select: {
      id: true,
      messages: {
        orderBy: { createdAt: "desc" },
        take: 51,
        select: {
          id: true,
          conversationId: true,
          authorId: true,
          body: true,
          attachments: true,
          readAt: true,
          createdAt: true,
          author: { select: { name: true } },
        },
      },
    },
  })
  const chatExisting = chat
    ? {
        conversationId: chat.id,
        hasMore: chat.messages.length > 50,
        messages: chat.messages
          .slice(0, 50)
          .reverse()
          .map<ChatMessageDTO>((m) => ({
            id: m.id,
            conversationId: m.conversationId,
            authorId: m.authorId,
            authorName: m.author.name ?? "User",
            body: m.body,
            attachments: Array.isArray(m.attachments)
              ? (m.attachments as string[]).map((u) => signChatUrl(u))
              : [],
            readAt: m.readAt ? m.readAt.toISOString() : null,
            createdAt: m.createdAt.toISOString(),
          })),
      }
    : null

  const paid = order.payments.length > 0
  // Step 14: the dispute thread renders at the top — when an order is
  // disputed the tailor's next move is their response, not the pipeline.
  const dispute = await loadDisputeForOrder(order.id)
  const snapshot = (order.measurementSnapshot ?? null) as {
    label: string
    unit: string
    data: Record<string, number | string>
  } | null

  // Accept-form default: the longest turnaround across the ordered listings.
  const suggestedDays = Math.max(1, ...order.items.map((i) => i.listing.turnaroundDays || 7))

  const placed = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short" }).format(order.createdAt)
  const releaseHrs = autoreleaseHours()

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 py-10 sm:px-6">
      <p className="text-small text-muted-foreground">
        <Link
          href="/studio/orders"
          className="flex items-center gap-1.5 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          ← All orders
        </Link>
      </p>

      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="tnum font-display text-h2">{order.number}</h1>
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${ORDER_STATUS_STYLES[order.status] ?? ""}`}
          >
            {orderStatusBadge(order.status)}
          </span>
        </div>
        <p className="text-small text-muted-foreground">
          {order.customer.name ?? order.customer.phone ?? "Customer"} · placed {placed}
          {order.dueDate
            ? ` · due ${new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(order.dueDate)}`
            : ""}
        </p>
      </header>

      {/* ── Dispute (Step 14, spec 3.9) — top slot on purpose ── */}
      {dispute ? <DisputeCard dispute={dispute} viewerRole="TAILOR" /> : null}

      {/* ── Respond to a new request ─────────────────────────────── */}
      {order.status === "REQUESTED" ? (
        <Card className="border-accent/50">
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="font-display text-h3">Respond to this request</h2>
            <RespondPanel orderId={order.id} suggestedDays={suggestedDays} />
          </CardContent>
        </Card>
      ) : null}

      {/* ── Await payment ────────────────────────────────────────── */}
      {order.status === "ACCEPTED" && !paid ? (
        <Card className="border-warning/40">
          <CardContent className="flex flex-col gap-1 p-4 sm:p-6">
            <h2 className="font-display text-h3">Waiting for escrow payment</h2>
            <p className="text-small text-muted-foreground">
              The customer has been asked to pay {formatMoney(order.totalMinor, order.currency)}{" "}
              into escrow. Work can start once the money is held — the platform
              guards it, you don&apos;t have to chase payment.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {/* ── Pipeline steps ───────────────────────────────────────── */}
      {order.status === "PAID_ESCROW" || order.status === "IN_PROGRESS" || order.status === "ADJUSTMENTS" || order.status === "READY_FOR_FITTING" ? (
        <Card>
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="font-display text-h3">Job progress</h2>
            <div className="flex flex-wrap gap-2">
              {order.status === "PAID_ESCROW" ? (
                <StepButton
                  orderId={order.id}
                  step="start"
                  label="Start work"
                  success="Work started — the customer has been notified"
                  icon="play"
                />
              ) : null}
              {order.status === "IN_PROGRESS" || order.status === "ADJUSTMENTS" ? (
                <>
                  <StepButton
                    orderId={order.id}
                    step="fitting"
                    label="Invite to fitting"
                    success="Fitting invitation sent"
                    icon="scissors"
                    variant="secondary"
                  />
                  <StepButton
                    orderId={order.id}
                    step="finish"
                    label="Work finished"
                    success="Marked ready for hand-over"
                    icon="party"
                  />
                </>
              ) : null}
              {order.status === "READY_FOR_FITTING" ? (
                <StepButton
                  orderId={order.id}
                  step="finish"
                  label="Finish without waiting"
                  success="Marked ready for hand-over"
                  icon="party"
                  variant="secondary"
                />
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              Escrow is holding {formatMoney(order.totalMinor, order.currency)} for this job.
              Milestones below show the customer your progress as you go.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {/* ── Milestones ───────────────────────────────────────────── */}
      {["IN_PROGRESS", "ADJUSTMENTS", "READY_FOR_FITTING", "READY_FOR_DELIVERY", "DELIVERED", "COMPLETED"].includes(order.status) ? (
        <Card>
          <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
            <h2 className="font-display text-h3">Milestones</h2>
            {order.milestones.length > 0 ? (
              <ul className="flex flex-col divide-y divide-border">
                {order.milestones.map((m) => (
                  <li key={m.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="text-small font-medium text-foreground">{m.title}</p>
                      <p className="tnum text-xs text-muted-foreground">
                        {new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(m.createdAt)}
                      </p>
                    </div>
                    {m.note ? <p className="text-small text-muted-foreground">{m.note}</p> : null}
                    {(Array.isArray(m.photos) ? (m.photos as string[]) : []).length > 0 ? (
                      <div className="flex flex-wrap gap-2">
                        {(m.photos as string[]).map((url) => (
                           
                          <img
                            key={url}
                            src={signMilestoneUrl(url)}
                            alt={`Progress photo — ${m.title}`}
                            className="size-20 rounded-md border border-border object-cover"
                            loading="lazy"
                          />
                        ))}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-small text-muted-foreground">
                No milestones yet — posting progress photos keeps the customer
                confident and your timeline honest.
              </p>
            )}
            {["IN_PROGRESS", "ADJUSTMENTS", "READY_FOR_FITTING"].includes(order.status) ? (
              <div className="border-t border-border pt-4">
                <MilestoneForm orderId={order.id} />
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {/* ── Hand-over ───────────────────────────────────────────── */}
      {order.status === "READY_FOR_DELIVERY" ? (
        <Card className="border-accent/50">
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="font-display text-h3">Hand over the garment</h2>
            <DeliverPanel
              orderId={order.id}
              requiresCode={order.fulfilment === "TAILOR_DELIVERY"}
              autoreleaseHours={releaseHrs}
            />
          </CardContent>
        </Card>
      ) : null}

      {order.status === "DELIVERED" ? (
        <Card className="border-success/40">
          <CardContent className="flex flex-col gap-1 p-4 sm:p-6">
            <h2 className="font-display text-h3">Delivered — waiting on the customer</h2>
            <p className="text-small text-muted-foreground">
              Escrow releases when the customer confirms receipt, or
              automatically{" "}
              {order.autoReleaseAt
                ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short" }).format(order.autoReleaseAt)
                : `after ${releaseHrs}h`}
              . Your earnings land in your balance then.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {order.status === "COMPLETED" ? (
        <Card className="border-success/40">
          <CardContent className="flex flex-col gap-1 p-4 sm:p-6">
            <h2 className="font-display text-h3">Completed — paid out of escrow</h2>
            <p className="text-small text-muted-foreground">
              {formatMoney(order.totalMinor - order.platformFeeMinor, order.currency)} moved to
              your balance (platform fee {formatMoney(order.platformFeeMinor, order.currency)}).
              Payouts to your bank arrive with the earnings dashboard (build
              step 13).
            </p>
          </CardContent>
        </Card>
      ) : null}

      {/* ── Job details ─────────────────────────────────────────── */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="font-display text-h3">The job</h2>
            <ul className="flex flex-col divide-y divide-border">
              {order.items.map((item) => {
                const addons = Array.isArray(item.addonsSnapshot)
                  ? (item.addonsSnapshot as { id: string; name: string; priceMinor: number }[])
                  : []
                const unitMinor = item.priceMinor + addons.reduce((s, a) => s + a.priceMinor, 0)
                return (
                  <li key={item.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="font-medium text-foreground">{item.listing.title}</span>
                      <span className="tnum text-small font-semibold">
                        {formatMoney(unitMinor * item.quantity, order.currency)}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {item.package?.name ?? "Base service"} · × {item.quantity}
                      {item.fabricSource ? ` · ${item.fabricSource === "CUSTOMER" ? "customer's fabric" : "your fabric"}` : ""}
                    </p>
                    {item.notes ? (
                      <p className="text-small text-muted-foreground">“{item.notes}”</p>
                    ) : null}
                    {(Array.isArray(item.refImages) ? (item.refImages as string[]) : []).length > 0 ? (
                      <p className="text-xs text-info">{(item.refImages as string[]).length} reference photo(s) attached by the customer</p>
                    ) : null}
                  </li>
                )
              })}
            </ul>
            <div className="flex flex-col gap-1 border-t border-border pt-3 text-small">
              <p className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="tnum font-medium">{formatMoney(order.subtotalMinor, order.currency)}</span>
              </p>
              <p className="flex justify-between">
                <span className="text-muted-foreground">Delivery fee</span>
                <span className="tnum font-medium">{formatMoney(order.deliveryFeeMinor, order.currency)}</span>
              </p>
              <p className="flex justify-between border-t border-border pt-1">
                <span className="font-medium">Total in escrow</span>
                <span className="tnum font-display text-h3 font-semibold">
                  {formatMoney(order.totalMinor, order.currency)}
                </span>
              </p>
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          {snapshot && Object.keys(snapshot.data).length > 0 ? (
            <Card>
              <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
                <h2 className="font-display text-h3">Measurements — {snapshot.label}</h2>
                <p className="text-small text-muted-foreground">Frozen at checkout.</p>
                <dl className="flex flex-col gap-1">
                  {Object.entries(snapshot.data).map(([key, value]) => (
                    <div key={key} className="flex items-baseline justify-between gap-3 border-b border-border/60 py-1">
                      <dt className="text-small text-muted-foreground">{measurementInfo(key).label}</dt>
                      <dd className="tnum text-small font-medium text-foreground">
                        {typeof value === "number" && measurementInfo(key).kind === "length"
                          ? `${value} cm`
                          : String(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardContent className="flex flex-col gap-1 p-4 sm:p-6">
              <h2 className="font-display text-h3">Hand-over details</h2>
              <p className="text-small text-foreground">
                {order.fulfilment === "DROPOFF"
                  ? "Customer drops off fabric / picks up at your studio"
                  : order.fulfilment === "PICKUP"
                    ? "Customer collects from your studio"
                    : "You deliver to the customer's address"}
              </p>
              {order.deliveryAddress ? (
                <p className="text-small text-muted-foreground">
                  {order.deliveryAddress.line1}, {order.deliveryAddress.city}, {order.deliveryAddress.state}
                </p>
              ) : null}
              {order.fulfilment === "TAILOR_DELIVERY" ? (
                <p className="text-xs text-muted-foreground">
                  At hand-over, enter the 6-digit code from the customer&apos;s
                  order page to confirm delivery.
                </p>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* ── Chat (Step 11) ───────────────────────────────────── */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
          <h2 className="font-display text-h3">Chat with {order.customer.name ?? "the customer"}</h2>
          <OrderChatCard
            orderId={order.id}
            orderNumber={order.number}
            orderHref={`/studio/orders/${order.id}`}
            me={{ id: user.id, name: user.name ?? "You" }}
            other={{ name: order.customer.name ?? "Customer" }}
            existing={chatExisting}
          />
        </CardContent>
      </Card>

      {/* ── Timeline ────────────────────────────────────────────── */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
          <h2 className="font-display text-h3">Timeline</h2>
          <ol className="flex flex-col">
            {order.events.map((event, i) => (
              <li key={event.id} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <span
                    aria-hidden="true"
                    className={`mt-1 size-3 shrink-0 rounded-full border-2 ${
                      i === order.events.length - 1 ? "border-accent bg-accent" : "border-border bg-surface"
                    }`}
                  />
                  {i < order.events.length - 1 ? (
                    <span aria-hidden="true" className="w-px flex-1 bg-border" />
                  ) : null}
                </div>
                <div className="flex flex-col gap-0.5 pb-5">
                  <p className="text-small font-medium text-foreground">{orderStatusBadge(event.status)}</p>
                  {event.note ? <p className="text-small text-muted-foreground">{event.note}</p> : null}
                  <p className="tnum text-xs text-muted-foreground">
                    {new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short" }).format(event.createdAt)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  )
}
