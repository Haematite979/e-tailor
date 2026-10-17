/**
 * In-process realtime event bus (Step 11, spec 3.7/1 "Realtime").
 *
 * Design (D-051): the launch target is a single self-hosted instance
 * (D-001), so a plain in-process pub/sub + one SSE endpoint per session
 * is the right size — no Pusher/Ably/Redis dependency. The surface is
 * deliberately tiny so a multi-instance deployment swaps this file for a
 * Redis pub/sub implementation without touching call sites.
 *
 * Channel = userId. Everything a signed-in user may stream is addressed
 * to their own id only — the SSE route authenticates before subscribing,
 * and publishers pass explicit recipient ids (never "broadcast").
 *
 * The Map lives on globalThis so Next.js dev hot-reloads don't drop
 * subscribers between module instantiations.
 */

export type BusEvent =
  | { type: "message"; payload: LiveMessage }
  | { type: "notification"; payload: LiveNotification }
  | { type: "read"; payload: LiveRead }
  | { type: "typing"; payload: LiveTyping }
  | { type: "notifications-read"; payload: { at: string } }

/** A chat message as seen by a live client (attachments already signed). */
export type LiveMessage = {
  id: string
  conversationId: string
  authorId: string
  authorName: string
  body: string
  attachments: string[]
  createdAt: string
}

/** A bell-row notification as seen by a live client. */
export type LiveNotification = {
  id: string
  type: string
  title: string
  body: string
  href: string | null
  createdAt: string
}

/** The counterparty just read my messages up to `at`; the reader's own
 *  badge decrements by `count`. */
export type LiveRead = { conversationId: string; readerId: string; at: string; count: number }

/** The counterparty is typing in this conversation (4s client-side expiry). */
export type LiveTyping = { conversationId: string; from: string }

type Listener = (event: BusEvent) => void

const globalStore = globalThis as typeof globalThis & {
  __etailorBus?: Map<string, Set<Listener>>
}

function bus(): Map<string, Set<Listener>> {
  if (!globalStore.__etailorBus) globalStore.__etailorBus = new Map()
  return globalStore.__etailorBus
}

/** Subscribe to one user's channel. Returns an unsubscribe function. */
export function subscribe(userId: string, listener: Listener): () => void {
  const channels = bus()
  let listeners = channels.get(userId)
  if (!listeners) {
    listeners = new Set()
    channels.set(userId, listeners)
  }
  listeners.add(listener)
  return () => {
    const set = channels.get(userId)
    if (!set) return
    set.delete(listener)
    if (set.size === 0) channels.delete(userId)
  }
}

/** Publish an event to explicit recipients. Unknown ids are a no-op. */
export function publish(userIds: readonly string[], event: BusEvent): void {
  const channels = bus()
  for (const id of userIds) {
    const listeners = channels.get(id)
    if (!listeners) continue
    for (const listener of listeners) {
      try {
        listener(event)
      } catch (err) {
        // A broken stream must never break the publisher (mutation path).
        console.error("[events] listener threw", err)
      }
    }
  }
}

/** Active connection count (diagnostics / the Step 11 checks). */
export function connectionCount(userId?: string): number {
  if (userId) return bus().get(userId)?.size ?? 0
  let total = 0
  for (const set of bus().values()) total += set.size
  return total
}
