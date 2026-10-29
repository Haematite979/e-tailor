/**
 * Notification dispatcher (Step 11, spec 3.11 / 3.5 line "every status
 * change … triggers notifications").
 *
 * ONE entry point per concern:
 *   - notifyUser(...) for direct/one-off events
 *   - notifyOrderEvent(...) for order lifecycle changes (resolves the
 *     counterparty so actions only pass the order + who acted)
 *
 * Channels: in-app bell row (always — core UX, D-053) + live SSE push,
 * with email / SMS fallback gated by the user's per-category preferences
 * (User.notificationPrefs, spec 3.11 "user-level preferences per event
 * type"; v1 categories: orders / messages / money).
 *
 * `message.received` deliberately writes NO bell row — the live Messages
 * badge is the in-app signal (design decision #6) — it only fans out to
 * email/SMS per prefs.
 *
 * Failures in email/SMS never break the caller: providers are awaited
 * inside a catch-all so a provider outage degrades to in-app only.
 */
import { db } from "@/lib/db"
import { publish, type LiveNotification } from "@/lib/events"
import { getEmailProvider } from "@/lib/email"

// ---------------------------------------------------------------------------
// Event catalog (spec 3.11 key events, completed through Step 14)
// ---------------------------------------------------------------------------

export type NotifyEventType =
  | "order.requested" // tailor: new request
  | "order.quoted" // customer: counter-offer received
  | "order.accepted" // customer: accepted — pay into escrow
  | "order.declined" // customer: tailor declined
  | "order.paid" // tailor: payment received into escrow
  | "order.status" // both: status changed (start/fitting/finish/adjust)
  | "order.milestone" // customer: milestone posted
  | "order.delivered" // customer: delivered — confirm to release
  | "order.completed" // tailor: escrow released
  | "order.cancelled" // counterparty: cancelled
  | "order.refunded" // customer: refund issued
  | "order.due_soon" // both: due within 24h
  | "order.sla_expired" // customer: request expired, nothing charged
  | "order.autoreleased" // both: escrow auto-released
  | "message.received" // email/SMS only — live badge is the in-app signal
  | "chat.inquiry" // tailor: new pre-order inquiry
  | "review.received" // tailor: a completed order was reviewed (Step 12)
  | "review.reply_posted" // customer: the tailor replied to their review
  | "performance.warning" // tailor: metrics below thresholds — fix or suspend
  | "performance.suspended" // tailor: suspended for poor performance
  | "payout.sent" // tailor: payout settled at the provider (Step 13)
  | "payout.failed" // tailor (+ admin when terminal): payout failed
  | "dispute.opened" // tailor: customer opened a dispute — escrow frozen (Step 14)
  | "dispute.responded" // customer: the tailor responded to the dispute
  | "dispute.evidence_added" // counterparty: new evidence/note in the thread
  | "dispute.resolved" // both: admin ruling delivered (all four outcomes)
  | "listing.moderated" // tailor: admin deactivated/reactivated their listing (Step 15)
  | "review.moderated" // customer: admin hid/restored their review (Step 15)
  | "tailor.status" // tailor: admin suspended/restored the studio (Step 15)
  | "request.new" // tailors: a brief matching their categories is on the board (D-112)
  | "request.bid" // customer: a bid arrived on their brief
  | "request.not_awarded" // tailor: another bid won the brief
  | "request.closed" // tailor: the customer closed the brief without awarding
  | "request.expired" // customer (+ bidders): the board window lapsed

export type PrefCategory = "orders" | "messages" | "money"

const CATEGORY_BY_EVENT: Record<NotifyEventType, PrefCategory> = {
  "order.requested": "orders",
  "order.quoted": "orders",
  "order.accepted": "orders",
  "order.declined": "orders",
  "order.paid": "money",
  "order.status": "orders",
  "order.milestone": "orders",
  "order.delivered": "orders",
  "order.completed": "money",
  "order.cancelled": "orders",
  "order.refunded": "money",
  "order.due_soon": "orders",
  "order.sla_expired": "orders",
  "order.autoreleased": "money",
  "message.received": "messages",
  "chat.inquiry": "messages",
  "review.received": "orders",
  "review.reply_posted": "orders",
  "performance.warning": "orders",
  "performance.suspended": "orders",
  "payout.sent": "money",
  "payout.failed": "money",
  "dispute.opened": "orders",
  "dispute.responded": "orders",
  "dispute.evidence_added": "orders",
  "dispute.resolved": "money",
  "listing.moderated": "orders",
  "review.moderated": "orders",
  "tailor.status": "orders",
  "request.new": "orders",
  "request.bid": "orders",
  "request.not_awarded": "orders",
  "request.closed": "orders",
  "request.expired": "orders",
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

export type ChannelPrefs = Record<PrefCategory, boolean>

export type NotificationPrefs = {
  email: ChannelPrefs
  sms: ChannelPrefs
}

export const DEFAULT_PREFS: NotificationPrefs = {
  email: { orders: true, messages: false, money: true },
  sms: { orders: false, messages: false, money: false },
}

export function parsePrefs(raw: unknown): NotificationPrefs {
  if (!raw || typeof raw !== "object") return DEFAULT_PREFS
  const src = raw as Partial<NotificationPrefs>
  const pick = (channel: "email" | "sms"): ChannelPrefs => {
    const c = src[channel]
    return {
      orders: typeof c?.orders === "boolean" ? c.orders : DEFAULT_PREFS[channel].orders,
      messages: typeof c?.messages === "boolean" ? c.messages : DEFAULT_PREFS[channel].messages,
      money: typeof c?.money === "boolean" ? c.money : DEFAULT_PREFS[channel].money,
    }
  }
  return { email: pick("email"), sms: pick("sms") }
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

export type NotifyInput = {
  userId: string
  type: NotifyEventType
  title: string
  body: string
  /** In-app click target. */
  href?: string | null
  /** Suppress the bell row (message.received). Defaults to writing one. */
  skipInApp?: boolean
  /** Stored in the payload; sweeps use it to dedupe per order per day. */
  orderId?: string
}

/** Fire one notification across the enabled channels for a user. */
export async function notifyUser(input: NotifyInput): Promise<void> {
  const category = CATEGORY_BY_EVENT[input.type]

  const user = await db.user.findUnique({
    where: { id: input.userId },
    select: { id: true, email: true, phone: true, notificationPrefs: true },
  })
  if (!user) return

  const prefs = parsePrefs(user.notificationPrefs)

  // --- in-app bell row + live push ----------------------------------------
  if (!input.skipInApp) {
    const row = await db.notification.create({
      data: {
        userId: user.id,
        type: input.type,
        payload: {
          title: input.title,
          body: input.body,
          href: input.href ?? null,
          orderId: input.orderId ?? null,
        },
      },
    })
    const live: LiveNotification = {
      id: row.id,
      type: row.type,
      title: input.title,
      body: input.body,
      href: input.href ?? null,
      createdAt: row.createdAt.toISOString(),
    }
    publish([user.id], { type: "notification", payload: live })
  }

  // --- email fallback ------------------------------------------------------
  if (user.email && prefs.email[category]) {
    try {
      await getEmailProvider().send({
        to: user.email,
        subject: input.title,
        text: `${input.body}\n\n${
          input.href ? `Open: ${process.env.NEXTAUTH_URL ?? ""}${input.href}\n\n` : ""
        }You can change which emails you receive in Account → Settings.\n— e-Tailor`,
      })
    } catch (err) {
      console.error(`[notify] email failed for ${input.type}`, err)
    }
  }

  // --- SMS fallback --------------------------------------------------------
  if (user.phone && prefs.sms[category]) {
    try {
      const { getSmsProvider } = await import("@/lib/sms")
      const provider = getSmsProvider()
      await provider.sendMessage?.(user.phone, `${input.title} — ${input.body}`)
    } catch (err) {
      console.error(`[notify] sms failed for ${input.type}`, err)
    }
  }
}

// ---------------------------------------------------------------------------
// Order events — resolve the counterparty, then notifyUser
// ---------------------------------------------------------------------------

export type OrderNotifyContext = {
  orderId: string
  /** Who performed the change — the OTHER party gets notified. null = system. */
  actorId: string | null
  type: NotifyEventType
  title: string
  body: string
}

/**
 * Notify the counterparty of an order change. `actorId` is excluded from
 * recipients; when null (system sweeps), BOTH parties are notified.
 * The order's customer + tailor user ids are read once here — callers
 * never hand me raw user lists, so a wrong recipient is impossible.
 */
export async function notifyOrderEvent(ctx: OrderNotifyContext): Promise<void> {
  const order = await db.order.findUnique({
    where: { id: ctx.orderId },
    select: {
      id: true,
      number: true,
      customerId: true,
      tailor: { select: { userId: true } },
    },
  })
  if (!order) return

  const recipients =
    ctx.actorId === null
      ? [order.customerId, order.tailor.userId]
      : [order.customerId, order.tailor.userId].filter((id) => id !== ctx.actorId)

  await Promise.all(
    recipients.map((userId) =>
      notifyUser({
        userId,
        type: ctx.type,
        title: ctx.title,
        body: ctx.body,
        href: orderHrefFor(userId, order.customerId, order.id),
        orderId: order.id,
      }),
    ),
  )
}

/** Customer links to /account/orders/…, tailor links to /studio/orders/…. */
export function orderHrefFor(userId: string, customerId: string, orderId: string): string {
  return userId === customerId
    ? `/account/orders/${orderId}`
    : `/studio/orders/${orderId}`
}
