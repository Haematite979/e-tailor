"use server"

/**
 * Chat actions (Step 11, spec 3.7/13).
 *
 * Trust rules (same discipline as the order actions):
 * - membership is STRUCTURAL on every query: the WHERE clause requires
 *   the caller to be the conversation's customer or the conversation's
 *   tailor — an outsider can never read, write or type into a thread
 * - sends are rate-limited per user (spec 13 explicitly lists chat)
 * - off-platform leakage is detected in PRE-PAYMENT conversations only,
 *   nudges (never blocks), and audits the signal for the fraud pass
 * - read receipts use a conditional updateMany (unread, not-mine → now)
 *   so concurrent reads race safely; typing is never persisted
 * - every send publishes a live SSE event to both parties (the open
 *   panel dedupes by message id) and fans out email/SMS per prefs
 */
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/rbac"
import { rateLimit } from "@/lib/rate-limit"
import { publish, type LiveMessage } from "@/lib/events"
import { notifyUser } from "@/lib/notify"
import { detectLeakage, isPrePayment, type LeakageKind } from "@/lib/leakage"
import { signChatUrl } from "@/lib/storage"

export type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? { data?: undefined } : { data: T }))
  | { ok: false; error: string }

const CHAT_PHOTO_RE = /^\/api\/files\/chat\/[a-f0-9]{32}\.(jpg|png|webp)$/
const PAGE_SIZE = 50

/** Wire format for one chat message (attachments pre-signed server-side). */
export type ChatMessageDTO = {
  id: string
  conversationId: string
  authorId: string
  authorName: string
  body: string
  attachments: string[]
  readAt: string | null
  createdAt: string
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Conversation where the caller is provably a member (structural WHERE). */
async function myConversation(conversationId: string, userId: string) {
  return db.conversation.findFirst({
    where: {
      id: conversationId,
      OR: [{ customerId: userId }, { tailor: { userId } }],
    },
    select: {
      id: true,
      customerId: true,
      tailorId: true,
      tailor: { select: { userId: true, businessName: true } },
      order: { select: { id: true, status: true, number: true } },
      listing: { select: { id: true, title: true } },
    },
  })
}

type MemberRow = NonNullable<Awaited<ReturnType<typeof myConversation>>>

function toDTO(
  row: { id: string; conversationId: string; authorId: string; body: string; attachments: unknown; readAt: Date | null; createdAt: Date },
  authorName: string,
): ChatMessageDTO {
  return {
    id: row.id,
    conversationId: row.conversationId,
    authorId: row.authorId,
    authorName,
    body: row.body,
    attachments: Array.isArray(row.attachments)
      ? (row.attachments as string[]).map((u) => signChatUrl(u))
      : [],
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }
}

/** Publish a freshly created message + prefs-gated email/SMS fallback. */
async function fanOutMessage(
  conv: MemberRow,
  message: { id: string; conversationId: string; authorId: string; body: string; attachments: unknown; createdAt: Date },
  authorName: string,
): Promise<void> {
  const live: LiveMessage = {
    id: message.id,
    conversationId: message.conversationId,
    authorId: message.authorId,
    authorName,
    body: message.body,
    attachments: Array.isArray(message.attachments)
      ? (message.attachments as string[]).map((u) => signChatUrl(u))
      : [],
    createdAt: message.createdAt.toISOString(),
  }
  // Both parties: the open panel dedupes by id; this also keeps a second
  // tab of the sender in sync.
  publish([conv.customerId, conv.tailor.userId], { type: "message", payload: live })

  // Email/SMS fallback to the counterparty (no bell row — the live
  // Messages badge is the in-app signal; design decision #6).
  const counterpartyId = message.authorId === conv.customerId ? conv.tailor.userId : conv.customerId
  const preview = message.body.trim().slice(0, 90) || "sent a photo"
  await notifyUser({
    userId: counterpartyId,
    type: "message.received",
    title: `New message from ${authorName}`,
    body: preview,
    href: `/messages/${message.conversationId}`,
    skipInApp: true,
  })
}

// ---------------------------------------------------------------------------
// Start conversations
// ---------------------------------------------------------------------------

/** Order chat: get-or-create the conversation for this order (caller must
 *  be the order's customer or tailor). Idempotent via the orderId unique. */
export async function startOrderChatAction(orderId: unknown): Promise<ActionResult<{ conversationId: string }>> {
  if (typeof orderId !== "string" || orderId.length < 6 || orderId.length > 40) {
    return { ok: false, error: "Unknown order." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`chat:${user.id}`, 30, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const order = await db.order.findFirst({
    where: { id: orderId, OR: [{ customerId: user.id }, { tailor: { userId: user.id } }] },
    select: { id: true, customerId: true, tailorId: true },
  })
  if (!order) return { ok: false, error: "That order isn't yours." }

  const existing = await db.conversation.findUnique({
    where: { orderId: order.id },
    select: { id: true },
  })
  const conversationId =
    existing?.id ??
    (
      await db.conversation.create({
        data: {
          orderId: order.id,
          customerId: order.customerId,
          tailorId: order.tailorId,
        },
        select: { id: true },
      })
    ).id

  return { ok: true, data: { conversationId } }
}

/** Pre-order inquiry: get-or-create the customer's thread about a listing. */
export async function startInquiryAction(listingId: unknown): Promise<ActionResult<{ conversationId: string }>> {
  if (typeof listingId !== "string" || listingId.length < 6 || listingId.length > 40) {
    return { ok: false, error: "Unknown listing." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`chat:${user.id}`, 30, 60_000)
  if (!limited.ok) return { ok: false, error: "Too many actions — wait a minute." }

  const listing = await db.listing.findUnique({
    where: { id: listingId },
    select: { id: true, title: true, tailorId: true, tailor: { select: { status: true, userId: true } } },
  })
  if (!listing || listing.tailor.status !== "ACTIVE") {
    return { ok: false, error: "That studio isn't taking inquiries." }
  }
  if (listing.tailor.userId === user.id) {
    return { ok: false, error: "That's your own studio — customers reach out to you." }
  }

  const existing = await db.conversation.findFirst({
    where: { listingId: listing.id, customerId: user.id, orderId: null },
    select: { id: true },
  })
  if (existing) return { ok: true, data: { conversationId: existing.id } }

  const created = await db.conversation.create({
    data: { listingId: listing.id, customerId: user.id, tailorId: listing.tailorId },
    select: { id: true },
  })

  await notifyUser({
    userId: listing.tailor.userId,
    type: "chat.inquiry",
    title: `New inquiry about “${listing.title}”`,
    body: "A customer is asking about this service — open it in Messages.",
    href: `/studio/messages/${created.id}`,
  })
  await logAudit(user.id, "chat.inquiry_start", `conversation:${created.id}`, { listingId: listing.id })

  return { ok: true, data: { conversationId: created.id } }
}

// ---------------------------------------------------------------------------
// Send
// ---------------------------------------------------------------------------

const sendSchema = z.object({
  body: z.string().trim().max(2000),
  attachments: z.array(z.string().regex(CHAT_PHOTO_RE)).max(4).default([]),
})

export type SendResult = {
  message: ChatMessageDTO
  /** Set when the leakage guardrail nudged the sender (pre-payment only). */
  warned: LeakageKind | null
}

export async function sendMessageAction(
  conversationId: unknown,
  input: unknown,
): Promise<ActionResult<SendResult>> {
  if (typeof conversationId !== "string" || conversationId.length < 6 || conversationId.length > 40) {
    return { ok: false, error: "Unknown conversation." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`chat:${user.id}`, 30, 60_000)
  if (!limited.ok) return { ok: false, error: "You're sending quickly — wait a moment." }

  const parsed = sendSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }
  const { body, attachments } = parsed.data
  if (!body && attachments.length === 0) {
    return { ok: false, error: "Write a message or attach a photo." }
  }

  const conv = await myConversation(conversationId, user.id)
  if (!conv) return { ok: false, error: "That conversation isn't yours." }

  // Guardrail scope: pre-payment only (listing inquiries always; order
  // chats until escrow is funded). Paid threads may legitimately share
  // courier links and contact details.
  const warned: LeakageKind | null =
    isPrePayment(conv.order?.status ?? null) && body ? (detectLeakage(body)?.kind ?? null) : null

  const created = await db.message.create({
    data: {
      conversationId: conv.id,
      authorId: user.id,
      orderId: conv.order?.id ?? null,
      body: body || "(photo)",
      attachments,
    },
  })
  await db.conversation.update({
    where: { id: conv.id },
    data: { updatedAt: new Date() },
  })

  const dto = toDTO(created, user.name ?? "You")
  await fanOutMessage(conv, created, user.name ?? "Someone")

  if (warned) {
    await logAudit(user.id, "chat.leakage_suspected", `conversation:${conv.id}`, {
      kind: warned,
      prePayment: true,
      orderStatus: conv.order?.status ?? "inquiry",
    })
  }

  return { ok: true, data: { message: dto, warned } }
}

// ---------------------------------------------------------------------------
// Read receipts
// ---------------------------------------------------------------------------

export async function markReadAction(
  conversationId: unknown,
): Promise<ActionResult<{ read: number }>> {
  if (typeof conversationId !== "string" || conversationId.length < 6 || conversationId.length > 40) {
    return { ok: false, error: "Unknown conversation." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`chatread:${user.id}`, 60, 60_000)
  if (!limited.ok) return { ok: false, error: "Slow down a moment." }

  const conv = await myConversation(conversationId, user.id)
  if (!conv) return { ok: false, error: "That conversation isn't yours." }

  // Conditional flip: only the counterparty's unread messages, so racing
  // readers never fight and a re-read is a no-op.
  const at = new Date()
  const flipped = await db.message.updateMany({
    where: { conversationId: conv.id, authorId: { not: user.id }, readAt: null },
    data: { readAt: at },
  })

  if (flipped.count > 0) {
    // Both parties: the counterparty's ticks flip to “read”, and the
    // reader's OWN header badge clears this thread's messages.
    publish([conv.customerId, conv.tailor.userId], {
      type: "read",
      payload: {
        conversationId: conv.id,
        readerId: user.id,
        at: at.toISOString(),
        count: flipped.count,
      },
    })
  }
  return { ok: true, data: { read: flipped.count } }
}

// ---------------------------------------------------------------------------
// Typing (never persisted — pure SSE, 4s client-side expiry)
// ---------------------------------------------------------------------------

export async function typingAction(conversationId: unknown): Promise<ActionResult> {
  if (typeof conversationId !== "string" || conversationId.length < 6 || conversationId.length > 40) {
    return { ok: false, error: "Unknown conversation." }
  }
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const limited = rateLimit(`chattype:${user.id}`, 20, 60_000)
  if (!limited.ok) return { ok: false, error: "Slow down a moment." }

  const conv = await myConversation(conversationId, user.id)
  if (!conv) return { ok: false, error: "That conversation isn't yours." }

  publish([conv.customerId, conv.tailor.userId], {
    type: "typing",
    payload: { conversationId: conv.id, from: user.id },
  })
  return { ok: true }
}

// ---------------------------------------------------------------------------
// History pagination ("load older" — no virtualization at demo scale)
// ---------------------------------------------------------------------------

export async function fetchOlderMessagesAction(
  conversationId: unknown,
  beforeIso: unknown,
): Promise<ActionResult<{ messages: ChatMessageDTO[]; hasMore: boolean }>> {
  if (typeof conversationId !== "string" || conversationId.length < 6 || conversationId.length > 40) {
    return { ok: false, error: "Unknown conversation." }
  }
  if (typeof beforeIso !== "string") return { ok: false, error: "Unknown position." }
  const before = new Date(beforeIso)
  if (Number.isNaN(before.getTime())) return { ok: false, error: "Unknown position." }

  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const conv = await myConversation(conversationId, user.id)
  if (!conv) return { ok: false, error: "That conversation isn't yours." }

  const rows = await db.message.findMany({
    where: { conversationId: conv.id, createdAt: { lt: before } },
    orderBy: { createdAt: "desc" },
    take: PAGE_SIZE + 1,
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
  })
  const hasMore = rows.length > PAGE_SIZE
  const page = rows.slice(0, PAGE_SIZE).reverse()
  return {
    ok: true,
    data: {
      messages: page.map((r) => toDTO(r, r.author.name ?? "User")),
      hasMore,
    },
  }
}

/** Catch-up after an SSE drop: everything newer than `afterIso`. */
export async function fetchNewerMessagesAction(
  conversationId: unknown,
  afterIso: unknown,
): Promise<ActionResult<{ messages: ChatMessageDTO[] }>> {
  if (typeof conversationId !== "string" || conversationId.length < 6 || conversationId.length > 40) {
    return { ok: false, error: "Unknown conversation." }
  }
  if (typeof afterIso !== "string") return { ok: false, error: "Unknown position." }
  const after = new Date(afterIso)
  if (Number.isNaN(after.getTime())) return { ok: false, error: "Unknown position." }

  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const conv = await myConversation(conversationId, user.id)
  if (!conv) return { ok: false, error: "That conversation isn't yours." }

  const rows = await db.message.findMany({
    where: { conversationId: conv.id, createdAt: { gt: after } },
    orderBy: { createdAt: "asc" },
    take: 200,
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
  })
  return { ok: true, data: { messages: rows.map((r) => toDTO(r, r.author.name ?? "User")) } }
}
