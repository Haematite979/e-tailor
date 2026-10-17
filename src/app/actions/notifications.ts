"use server"

/**
 * Notification actions (Step 11): live badge queries, mark-all-read,
 * and the per-channel preference matrix (spec 3.11).
 *
 * Every query is scoped structurally by the session user's id — there is
 * no path that reads or writes another user's notifications.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { getCurrentUser } from "@/lib/rbac"
import { publish } from "@/lib/events"
import { parsePrefs } from "@/lib/notify"

export type ActionResult<T = undefined> =
  | ({ ok: true } & (T extends undefined ? { data?: undefined } : { data: T }))
  | { ok: false; error: string }

// ---------------------------------------------------------------------------
// Badge data (initial render + SSE reconnect catch-up)
// ---------------------------------------------------------------------------

export type NotificationItemDTO = {
  id: string
  type: string
  title: string
  body: string
  href: string | null
  readAt: string | null
  createdAt: string
}

export type LiveBadgesDTO = {
  unreadMessages: number
  unreadNotifications: number
  notifications: NotificationItemDTO[]
}

/** Read-side payload format for one Notification row. */
function toDTO(row: {
  id: string
  type: string
  payload: unknown
  readAt: Date | null
  createdAt: Date
}): NotificationItemDTO {
  const p = (row.payload ?? {}) as { title?: string; body?: string; href?: string | null }
  return {
    id: row.id,
    type: row.type,
    title: p.title ?? "Update",
    body: p.body ?? "",
    href: p.href ?? null,
    readAt: row.readAt ? row.readAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  }
}

/**
 * Unread chat count across BOTH roles (customer threads + studio
 * threads) — a dual-role user sees one honest badge in the header.
 */
export async function getLiveBadgesAction(): Promise<ActionResult<LiveBadgesDTO>> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const [convs, notifications] = await Promise.all([
    db.conversation.findMany({
      where: { OR: [{ customerId: user.id }, { tailor: { userId: user.id } }] },
      select: {
        id: true,
        _count: {
          select: { messages: { where: { authorId: { not: user.id }, readAt: null } } },
        },
      },
    }),
    db.notification.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ])

  const unreadMessages = convs.reduce((sum, c) => sum + c._count.messages, 0)
  const unreadNotifications = await db.notification.count({
    where: { userId: user.id, readAt: null },
  })

  return {
    ok: true,
    data: {
      unreadMessages,
      unreadNotifications,
      notifications: notifications.map(toDTO),
    },
  }
}

// ---------------------------------------------------------------------------
// Mark all read
// ---------------------------------------------------------------------------

export async function markAllNotificationsReadAction(): Promise<ActionResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const at = new Date()
  const flipped = await db.notification.updateMany({
    where: { userId: user.id, readAt: null },
    data: { readAt: at },
  })
  if (flipped.count > 0) {
    // Sync the same user's other tabs.
    publish([user.id], { type: "notifications-read", payload: { at: at.toISOString() } })
  }
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------

const bool = z.boolean()
const channel = z.object({ orders: bool, messages: bool, money: bool })
const prefsSchema = z.object({ email: channel, sms: channel })

export async function updateNotificationPrefsAction(input: unknown): Promise<ActionResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const parsed = prefsSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: "That preference set isn't valid." }

  await db.user.update({
    where: { id: user.id },
    data: { notificationPrefs: parsed.data },
  })
  revalidatePath("/account/settings")
  return { ok: true }
}
