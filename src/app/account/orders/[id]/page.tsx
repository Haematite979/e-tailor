import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { PayEscrowButton } from "@/components/orders/pay-escrow-button"
import { PrintReceiptButton } from "@/components/orders/print-receipt-button"
import { OrderChatCard } from "@/components/chat/order-chat-card"
import { ReviewForm } from "@/components/reviews/review-form"
import { ReviewCard } from "@/components/reviews/review-card"
import { DisputeCard, loadDisputeForOrder } from "@/components/disputes/dispute-card"
import { DisputeOpener } from "@/components/disputes/open-dispute-form"
import type { ChatMessageDTO } from "@/app/actions/chat"
import {
  CancelPanel,
  DeliveryPanel,
  FittingPanel,
  QuotePanel,
} from "@/components/orders/lifecycle-panels"
import { db } from "@/lib/db"
import { fulfilmentLabel, measurementInfo } from "@/lib/catalog"
import { formatMoney } from "@/lib/format"
import { ORDER_STATUS_STYLES, orderStatusBadge } from "@/lib/order-status"
import {
  adjustmentsUsed,
  autoreleaseHours,
  revisionsIncluded,
} from "@/lib/order-flow"
import { DISPUTE_OPENABLE_STATUSES } from "@/lib/disputes"
import { deliveryCode } from "@/lib/delivery-code"
import { signChatUrl, signMilestoneUrl } from "@/lib/storage"
import { requireUser } from "@/lib/rbac"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft02Icon, BadgeCheckIcon, Location01Icon, ShieldCheckIcon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Order" }

/**
 * Order detail / placement confirmation (Step 8; payments Step 9; full
 * lifecycle Step 10). Ownership is structural: customerId in the WHERE
 * clause — one customer can never read another's order (spec Section 13).
 * Every panel below is status-gated so only the legal next move renders.
 */
export default async function OrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ placed?: string; paid?: string }>
}) {
  const { id } = await params
  const sp = await searchParams
  const user = await requireUser(`/account/orders/${id}`)
  const justPlaced = sp.placed === "1"
  const order = await db.order.findFirst({
    where: { id, customerId: user.id },
    select: {
      id: true,
      number: true,
      status: true,
      subtotalMinor: true,
      deliveryFeeMinor: true,
      discountMinor: true,
      totalMinor: true,
      currency: true,
      coupon: { select: { code: true } },
      fulfilment: true,
      measurementSnapshot: true,
      dueDate: true,
      autoReleaseAt: true,
      createdAt: true,
      tailor: { select: { businessName: true, slug: true, address: true } },
      deliveryAddress: { select: { line1: true, city: true, state: true } },
      quotes: {
        where: { status: "PENDING" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true, amountMinor: true, turnaroundDays: true, note: true },
      },
      milestones: {
        orderBy: { createdAt: "asc" },
        select: { id: true, title: true, note: true, photos: true, createdAt: true },
      },
      items: {
        // OrderItem carries no timestamps (spec sketch) — insertion order
        // via id keeps the review list stable.
        orderBy: { id: "asc" },
        select: {
          id: true,
          quantity: true,
          priceMinor: true,
          notes: true,
          fabricSource: true,
          addonsSnapshot: true,
          listing: { select: { title: true, slug: true } },
          package: { select: { name: true } },
        },
      },
      events: {
        orderBy: { createdAt: "asc" },
        select: { id: true, status: true, note: true, createdAt: true },
      },
      review: {
        select: {
          id: true,
          rating: true,
          fit: true,
          quality: true,
          communication: true,
          timeliness: true,
          body: true,
          photos: true,
          tailorReply: true,
          createdAt: true,
        },
      },
      payments: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          provider: true,
          providerRef: true,
          amountMinor: true,
          kind: true,
          status: true,
          createdAt: true,
        },
      },
    },
  })
  if (!order) notFound()

  // Step 11: the order chat thread, if one exists (created on first
  // intent — OrderChatCard offers the start button otherwise). Reading
  // by the orderId unique is safe here: this page already proved this
  // user owns the order, so any conversation found is theirs.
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

  const paidDeposit = order.payments.some((p) => p.kind === "ESCROW_DEPOSIT" && p.status === "SUCCESS")
  // Step 10 (D-043): escrow payment unlocks only after the tailor accepts
  // (and confirms the delivery fee). REQUESTED/QUOTED show waiting copy.
  const payable = !paidDeposit && order.status === "ACCEPTED" && order.totalMinor > 0
  // The ?paid=1 redirect only means the provider flow finished — the
  // banner must reflect money actually received (webhook = source of truth).
  const justPaid = sp.paid === "1" && paidDeposit
  const quote = order.quotes[0] ?? null
  const cancelable =
    ["REQUESTED", "QUOTED", "ACCEPTED", "PAID_ESCROW"].includes(order.status)
  const roundsIncluded = await revisionsIncluded(db, order.id)
  const roundsUsed = await adjustmentsUsed(db, order.id)
  const showCode =
    order.fulfilment === "TAILOR_DELIVERY" &&
    ["READY_FOR_DELIVERY", "DELIVERED"].includes(order.status)

  // Step 14: the dispute thread when one exists, else the calm opener
  // affordance on paid in-work/delivered orders (D-072 window).
  const dispute = await loadDisputeForOrder(order.id)
  const disputeOpenable =
    !dispute &&
    paidDeposit &&
    (DISPUTE_OPENABLE_STATUSES as readonly string[]).includes(order.status)

  const snapshot = (order.measurementSnapshot ?? null) as {
    label: string
    unit: string
    data: Record<string, number | string>
  } | null

  const placed = new Intl.DateTimeFormat("en-NG", {
    dateStyle: "full",
    timeStyle: "short",
  }).format(order.createdAt)

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 py-10 sm:px-6">
      <p className="text-small text-muted-foreground">
        <Link
          href="/account/orders"
          className="flex items-center gap-1.5 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <HugeiconsIcon icon={ArrowLeft02Icon} className="size-3.5" aria-hidden="true" /> All orders
        </Link>
      </p>

      {justPlaced && !justPaid ? (
        <div
          role="status"
          className="rise flex items-start gap-3 rounded-md border border-success/40 bg-success/10 p-4"
        >
          <HugeiconsIcon icon={ShieldCheckIcon} className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
          <div className="flex flex-col gap-0.5">
            <p className="font-medium text-foreground">
              Order placed — sent to {order.tailor.businessName}.
            </p>
            <p className="text-small text-muted-foreground">
              Pay into escrow below — the platform holds the money until you
              confirm delivery. Nothing is charged by just placing the order.
            </p>
          </div>
        </div>
      ) : null}

      {justPaid ? (
        <div
          role="status"
          className="rise flex items-start gap-3 rounded-md border border-success/40 bg-success/10 p-4"
        >
          <HugeiconsIcon icon={ShieldCheckIcon} className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
          <div className="flex flex-col gap-0.5">
            <p className="font-medium text-foreground">
              Payment received — {formatMoney(order.totalMinor, order.currency)} is held in escrow.
            </p>
            <p className="text-small text-muted-foreground">
              The tailor only gets paid after you confirm delivery. You can open a
              dispute if anything goes wrong.
            </p>
          </div>
        </div>
      ) : null}

      <header className="flex flex-col gap-1">
        <h1 className="tnum font-display text-h2">{order.number}</h1>
        <p className="flex flex-wrap items-center gap-2 text-small text-muted-foreground">
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${ORDER_STATUS_STYLES[order.status] ?? ""}`}
          >
            {orderStatusBadge(order.status)}
          </span>
          <span>Placed {placed}</span>
        </p>
        <p className="text-body text-muted-foreground">
          Tailor:{" "}
          <Link
            href={`/tailors/${order.tailor.slug}`}
            className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {order.tailor.businessName}
          </Link>
        </p>
      </header>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Items */}
        <Card>
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="font-display text-h3">Services</h2>
            <ul className="flex flex-col divide-y divide-border">
              {order.items.map((item) => {
                // Line total = unit (package/base + frozen add-ons) × qty.
                const addons = Array.isArray(item.addonsSnapshot)
                  ? (item.addonsSnapshot as { id: string; name: string; priceMinor: number }[])
                  : []
                const unitMinor = item.priceMinor + addons.reduce((s, a) => s + a.priceMinor, 0)
                return (
                <li key={item.id} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <Link
                      href={`/services/${item.listing.slug}`}
                      className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {item.listing.title}
                    </Link>
                    <p className="tnum text-small font-semibold text-foreground">
                      {formatMoney(unitMinor * item.quantity, order.currency)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary">{item.package?.name ?? "Base service"}</Badge>
                    <Badge variant="outline">× {item.quantity}</Badge>
                    {item.fabricSource ? (
                      <Badge variant="outline">
                        {item.fabricSource === "CUSTOMER" ? "My fabric" : "Tailor's fabric"}
                      </Badge>
                    ) : null}
                    {addons.map((a) => (
                      <Badge key={a.id} variant="outline">
                        {a.name}
                      </Badge>
                    ))}
                  </div>
                  {item.notes ? (
                    <p className="text-small text-muted-foreground">“{item.notes}”</p>
                  ) : null}
                </li>
                )
              })}
            </ul>
            <div className="flex flex-col gap-1 border-t border-border pt-3">
              <p className="flex items-baseline justify-between gap-3 text-small">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="tnum font-medium text-foreground">
                  {formatMoney(order.subtotalMinor, order.currency)}
                </span>
              </p>
              {order.discountMinor > 0 ? (
                <p className="flex items-baseline justify-between gap-3 text-small">
                  <span className="text-muted-foreground">
                    Promo {order.coupon?.code ? `${order.coupon.code} ` : ""}(platform-funded)
                  </span>
                  <span className="tnum font-medium text-success">
                    −{formatMoney(order.discountMinor, order.currency)}
                  </span>
                </p>
              ) : null}
              <p className="flex items-baseline justify-between gap-3 text-small">
                <span className="text-muted-foreground">
                  Delivery ({fulfilmentLabel(order.fulfilment)})
                </span>
                <span className="tnum font-medium text-foreground">
                  {order.deliveryFeeMinor > 0
                    ? formatMoney(order.deliveryFeeMinor, order.currency)
                    : order.fulfilment === "TAILOR_DELIVERY"
                      ? "Confirmed at acceptance"
                      : "—"}
                </span>
              </p>
              <p className="flex items-baseline justify-between gap-3 border-t border-border pt-2">
                <span className="font-medium text-foreground">Total due to escrow</span>
                <span className="tnum font-display text-h3 font-semibold text-foreground">
                  {formatMoney(order.totalMinor, order.currency)}
                </span>
              </p>
            </div>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          {/* Measurements snapshot (frozen at checkout, spec 3.4) */}
          {snapshot && Object.keys(snapshot.data).length > 0 ? (
            <Card>
              <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
                <h2 className="font-display text-h3">Measurements — {snapshot.label}</h2>
                <p className="text-small text-muted-foreground">
                  Frozen at checkout; later profile edits change nothing here.
                </p>
                <dl className="flex flex-col gap-1">
                  {Object.entries(snapshot.data).map(([key, value]) => (
                    <div key={key} className="flex items-baseline justify-between gap-3 border-b border-border/60 py-1">
                      <dt className="text-small text-muted-foreground">
                        {measurementInfo(key).label}
                      </dt>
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

          {/* Fulfilment */}
          <Card>
            <CardContent className="flex flex-col gap-2 p-4 sm:p-6">
              <h2 className="font-display text-h3">Delivery</h2>
              <p className="text-small text-foreground">{fulfilmentLabel(order.fulfilment)}</p>
              {order.fulfilment !== "TAILOR_DELIVERY" && order.tailor.address ? (
                <p className="flex items-start gap-2 text-small text-muted-foreground">
                  <HugeiconsIcon icon={Location01Icon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  {order.tailor.address}
                </p>
              ) : null}
              {order.deliveryAddress ? (
                <p className="flex items-start gap-2 text-small text-muted-foreground">
                  <HugeiconsIcon icon={Location01Icon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  {order.deliveryAddress.line1}, {order.deliveryAddress.city},{" "}
                  {order.deliveryAddress.state}
                </p>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* ── Receipt (paid orders, Step 13 spec 3.6) ─────────── */}
      {paidDeposit ? (
        <Card data-receipt>
          <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-h3">Receipt</h2>
                <p className="text-small text-muted-foreground">
                  Order {order.number} · placed {placed}
                </p>
              </div>
              <PrintReceiptButton />
            </div>

            <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-small sm:grid-cols-4">
              <div>
                <p className="text-muted-foreground">Tailor</p>
                <p className="font-medium">{order.tailor.businessName}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Customer</p>
                <p className="font-medium">{user.name ?? "Customer"}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Fulfilment</p>
                <p className="font-medium">{fulfilmentLabel(order.fulfilment)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Status</p>
                <p className="font-medium">{orderStatusBadge(order.status)}</p>
              </div>
            </div>

            <ul className="flex flex-col divide-y divide-border border-y border-border">
              {order.items.map((item) => {
                const addons = Array.isArray(item.addonsSnapshot)
                  ? (item.addonsSnapshot as { id: string; name: string; priceMinor: number }[])
                  : []
                const unitMinor = item.priceMinor + addons.reduce((s, a) => s + a.priceMinor, 0)
                return (
                  <li key={item.id} className="flex items-baseline justify-between gap-3 py-2">
                    <span>
                      <span className="font-medium">{item.listing.title}</span>
                      {item.package ? ` — ${item.package.name}` : ""}
                      {addons.length > 0
                        ? ` (+ ${addons.map((a) => a.name).join(", ")})`
                        : ""}
                      {item.quantity > 1 ? ` × ${item.quantity}` : ""}
                    </span>
                    <span className="tnum">{formatMoney(unitMinor * item.quantity, order.currency)}</span>
                  </li>
                )
              })}
            </ul>

            <dl className="flex flex-col gap-1 text-small">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-muted-foreground">Subtotal</dt>
                <dd className="tnum">{formatMoney(order.subtotalMinor, order.currency)}</dd>
              </div>
              {order.discountMinor > 0 ? (
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-muted-foreground">
                    Promo {order.coupon?.code ? `${order.coupon.code} ` : ""}(platform-funded)
                  </dt>
                  <dd className="tnum text-success">−{formatMoney(order.discountMinor, order.currency)}</dd>
                </div>
              ) : null}
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-muted-foreground">Delivery</dt>
                <dd className="tnum">{formatMoney(order.deliveryFeeMinor, order.currency)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 border-t border-border pt-1 font-medium">
                <dt>Total paid</dt>
                <dd className="tnum">{formatMoney(order.totalMinor, order.currency)}</dd>
              </div>
            </dl>

            <p className="text-xs text-muted-foreground">
              {(() => {
                const pay = order.payments.find(
                  (p) => p.kind === "ESCROW_DEPOSIT" && p.status === "SUCCESS",
                )
                return pay
                  ? `Paid ${new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(pay.createdAt)} · reference ${pay.providerRef} · held in escrow until delivery was confirmed.`
                  : ""
              })()}{" "}
              Fitisha Nigeria — support@fitisha.ng
            </p>
          </CardContent>
        </Card>
      ) : null}

      {/* ── Waiting on the tailor (REQUESTED, unpaid) ───────────── */}
      {order.status === "REQUESTED" && !paidDeposit ? (
        <Card>
          <CardContent className="flex flex-col gap-2 p-4 sm:p-6">
            <h2 className="font-display text-h3">Waiting for {order.tailor.businessName}</h2>
            <p className="text-small text-muted-foreground">
              They usually respond within 24 hours. You&apos;ll pay into escrow
              once they accept and confirm the delivery fee — nothing is
              charged while you wait, and a declined request costs nothing.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {/* ── Counter-offer (QUOTED) ────────────────────────────── */}
      {order.status === "QUOTED" && quote ? (
        <Card className="border-accent/50">
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="font-display text-h3">{order.tailor.businessName} sent a counter-offer</h2>
            {quote.note ? (
              <p className="text-small text-foreground">“{quote.note}”</p>
            ) : null}
            <QuotePanel
              orderId={order.id}
              amountNaira={formatMoney(quote.amountMinor, order.currency)}
              turnaroundDays={quote.turnaroundDays}
            />
          </CardContent>
        </Card>
      ) : null}

      {/* ── Pay into escrow (ACCEPTED only, D-043) ─────────────── */}
      {payable ? (
        <Card className="border-accent/50">
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="font-display text-h3">Payment</h2>
            <p className="text-small text-muted-foreground">
              {order.tailor.businessName} accepted the job
              {order.deliveryFeeMinor > 0
                ? ` and confirmed a ${formatMoney(order.deliveryFeeMinor, order.currency)} delivery fee`
                : ""}
              . Pay {formatMoney(order.totalMinor, order.currency)} into escrow — the
              platform holds the money, not the tailor. It is only released
              when you confirm delivery (or an admin rules on a dispute).
            </p>
            <PayEscrowButton orderId={order.id} />
            <p className="text-xs text-muted-foreground">
              Cards, bank transfer and USSD at checkout. If the order is
              cancelled before work starts, the money is refunded in full.
            </p>
          </CardContent>
        </Card>
      ) : null}

      {/* ── Fitting (READY_FOR_FITTING) ───────────────────────── */}
      {order.status === "READY_FOR_FITTING" ? (
        <Card className="border-warning/40">
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="font-display text-h3">Time for a fitting</h2>
            <p className="text-small text-muted-foreground">
              {order.tailor.businessName} invited you to try the garment on.
              Approve to let them finish, or tell them what needs adjusting.
            </p>
            <FittingPanel orderId={order.id} roundsUsed={roundsUsed} roundsIncluded={roundsIncluded} />
          </CardContent>
        </Card>
      ) : null}

      {/* ── Delivery confirmation (DELIVERED) ─────────────────── */}
      {order.status === "DELIVERED" ? (
        <Card className="border-accent/50">
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="font-display text-h3">Confirm delivery</h2>
            <DeliveryPanel
              orderId={order.id}
              code={deliveryCode(order.id)}
              autoreleaseHours={autoreleaseHours()}
              showCode={showCode}
            />
          </CardContent>
        </Card>
      ) : null}

      {/* ── Dispute thread (Step 14, spec 3.9) ────────────── */}
      {dispute ? <DisputeCard dispute={dispute} viewerRole="CUSTOMER" /> : null}

      {/* ── Calm dispute affordance (paid, in-work/delivered) ─ */}
      {disputeOpenable ? (
        <DisputeOpener
          orderId={order.id}
          tailorName={order.tailor.businessName}
          delivered={order.status === "DELIVERED"}
        />
      ) : null}

      {/* ── Review (COMPLETED, Step 12 spec 3.8) ─────────────── */}
      {order.status === "COMPLETED" && !order.review ? (
        <Card className="border-accent/50">
          <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
            <div>
              <h2 className="font-display text-h3">How did {order.tailor.businessName} do?</h2>
              <p className="text-small text-muted-foreground">
                Rate the fit, the quality, the communication and the timing.
                Your review is public on their storefront — only customers
                with a completed order can leave one.
              </p>
            </div>
            <ReviewForm orderId={order.id} tailorName={order.tailor.businessName} />
          </CardContent>
        </Card>
      ) : null}

      {order.review ? (
        <Card>
          <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
            <h2 className="font-display text-h3">Your review</h2>
            <ReviewCard
              review={{
                ...order.review,
                photos: Array.isArray(order.review.photos)
                  ? (order.review.photos as string[])
                  : [],
                authorName: user.name,
                orderNumber: order.number,
              }}
            />
          </CardContent>
        </Card>
      ) : null}

      {/* ── Hand-over code while the tailor is on the way ────── */}
      {showCode && order.status === "READY_FOR_DELIVERY" ? (
        <Card className="border-info/40">
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="font-display text-h3">On its way to you</h2>
            <div className="flex flex-col gap-1 rounded-md border border-info/40 bg-info/10 p-3">
              <p className="text-small font-medium text-foreground">Your hand-over code</p>
              <p className="tnum font-display text-h2 tracking-[0.3em] text-info">
                {deliveryCode(order.id)}
              </p>
              <p className="text-xs text-muted-foreground">
                Read this to the tailor when they deliver — it confirms you
                received the garment and triggers the release window.
              </p>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Milestones (progress photos, Step 10) */}
      {order.milestones.length > 0 ? (
        <Card>
          <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
            <h2 className="font-display text-h3">Progress</h2>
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
          </CardContent>
        </Card>
      ) : null}

      {/* Chat (Step 11, spec 2.1: order pages include chat) */}
      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
          <h2 className="font-display text-h3">Chat with {order.tailor.businessName}</h2>
          <OrderChatCard
            orderId={order.id}
            orderNumber={order.number}
            orderHref={`/account/orders/${order.id}`}
            me={{ id: user.id, name: user.name ?? "You" }}
            other={{ name: order.tailor.businessName }}
            existing={chatExisting}
          />
        </CardContent>
      </Card>

      {/* Timeline */}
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
                      i === order.events.length - 1
                        ? "border-accent bg-accent"
                        : "border-border bg-surface"
                    }`}
                  />
                  {i < order.events.length - 1 ? (
                    <span aria-hidden="true" className="w-px flex-1 bg-border" />
                  ) : null}
                </div>
                <div className="flex flex-col gap-0.5 pb-5">
                  <p className="text-small font-medium text-foreground">
                    {orderStatusBadge(event.status)}
                  </p>
                  {event.note ? (
                    <p className="text-small text-muted-foreground">{event.note}</p>
                  ) : null}
                  <p className="tnum text-xs text-muted-foreground">
                    {new Intl.DateTimeFormat("en-NG", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(event.createdAt)}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      {/* What happens next */}
      <Card className="border-success/40">
        <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
          <h2 className="flex items-center gap-2 font-display text-h3">
            <HugeiconsIcon icon={BadgeCheckIcon} className="size-5 text-success" aria-hidden="true" />
            What happens next
          </h2>
          <ol className="flex flex-col gap-2 text-small text-foreground">
            {[
              `${order.tailor.businessName} reviews your request and accepts (usually within 24 hours).`,
              "You pay the total into escrow — the platform holds the money, not the tailor.",
              "The work happens: progress photos at every milestone, chat for questions.",
              "You confirm delivery, and only then is the money released.",
            ].map((step, i) => (
              <li key={i} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/10 text-xs font-semibold text-accent-text tnum"
                >
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <p className="text-small text-muted-foreground">
            {paidDeposit || ["IN_PROGRESS", "READY_FOR_FITTING", "ADJUSTMENTS", "READY_FOR_DELIVERY", "DELIVERED", "COMPLETED"].includes(order.status)
              ? "Your money is held safely by the platform until you approve the work."
              : order.status === "QUOTED"
                ? "Accept or decline the counter-offer above — nothing is charged either way until you pay into escrow."
                : `You'll pay into escrow once ${order.tailor.businessName} accepts — usually within 24 hours.`}
          </p>
        </CardContent>
      </Card>

      {/* Receipts */}
      {order.payments.length > 0 ? (
        <Card>
          <CardContent className="flex flex-col gap-3 p-4 sm:p-6">
            <h2 className="font-display text-h3">Payments</h2>
            <ul className="flex flex-col divide-y divide-border">
              {order.payments.map((payment) => (
                <li key={payment.id} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                  <div className="flex flex-col gap-0.5">
                    <p className="text-small font-medium text-foreground">
                      {payment.kind === "ESCROW_DEPOSIT" ? "Escrow deposit" : payment.kind} ·{" "}
                      <span className="capitalize text-muted-foreground">{payment.provider.replace("-", " ")}</span>
                    </p>
                    <p className="tnum text-xs text-muted-foreground">{payment.providerRef}</p>
                  </div>
                  <p className="flex items-baseline gap-2 sm:justify-end">
                    <span className="tnum text-small font-semibold text-foreground">
                      {formatMoney(payment.amountMinor, order.currency)}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
                        payment.status === "SUCCESS"
                          ? "bg-success/10 text-success"
                          : payment.status === "FAILED"
                            ? "bg-danger/10 text-danger"
                            : "bg-surface-2 text-muted-foreground"
                      }`}
                    >
                      {payment.status === "SUCCESS"
                        ? "Paid"
                        : payment.status === "FAILED"
                          ? "Failed"
                          : "Started"}
                    </span>
                  </p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button asChild variant="secondary">
          <Link href="/search">Order something else</Link>
        </Button>
        <Button asChild variant="ghost">
          <Link href="/account">Back to account</Link>
        </Button>
        {cancelable ? (
          <span className="ml-auto">
            <CancelPanel orderId={order.id} refundable={order.status === "PAID_ESCROW"} />
          </span>
        ) : null}
      </div>
    </div>
  )
}
