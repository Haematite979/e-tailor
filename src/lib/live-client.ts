"use client"

/**
 * Client realtime plumbing (Step 11).
 *
 * ONE EventSource per browser tab, shared by every consumer (header
 * badges, open chat panel, page refreshers) via a subscriber registry —
 * browsers cap same-domain SSE connections, so three components must
 * never open three streams.
 *
 * EventSource reconnects automatically; when the server's `ready` event
 * fires a SECOND time (i.e. after a drop), subscribers receive a
 * synthetic `reconnect` event and refetch whatever they missed. The
 * ChatPanel additionally registers itself as the "active conversation"
 * so the header badge can skip counting messages rendered on screen.
 */
import { useEffect } from "react"

import type { BusEvent } from "@/lib/events"

export type ClientLiveEvent = BusEvent | { type: "reconnect" }

type Handler = (event: ClientLiveEvent) => void

const EVENT_NAMES = [
  "message",
  "notification",
  "read",
  "typing",
  "notifications-read",
  "ready",
] as const

// --- singleton stream -------------------------------------------------------

let source: EventSource | null = null
let refCount = 0
const handlers = new Set<Handler>()
let connectedOnce = false

function ensureStream(): void {
  if (source || typeof window === "undefined") return

  source = new EventSource("/api/events")

  source.addEventListener("ready", () => {
    if (connectedOnce) {
      // A drop + auto-reconnect just happened — consumers must catch up.
      for (const h of handlers) h({ type: "reconnect" })
    }
    connectedOnce = true
  })

  for (const name of EVENT_NAMES) {
    if (name === "ready") continue
    source.addEventListener(name, (ev) => {
      let payload: unknown = null
      try {
        payload = JSON.parse((ev as MessageEvent<string>).data)
      } catch {
        return
      }
      const event = { type: name, payload } as ClientLiveEvent
      for (const h of handlers) h(event)
    })
  }
}

function teardownStream(): void {
  if (refCount > 0 || !source) return
  source.close()
  source = null
  connectedOnce = false
}

/** Subscribe a component to the live stream for its mounted lifetime. */
export function useLiveEvents(handler: Handler): void {
  useEffect(() => {
    handlers.add(handler)
    refCount++
    ensureStream()
    return () => {
      handlers.delete(handler)
      refCount--
      teardownStream()
    }
     
  }, [handler])
}

// --- active conversation registry (badge vs. on-screen message) -------------

let activeConversationId: string | null = null

export function setActiveConversation(id: string | null): void {
  activeConversationId = id
}

export function getActiveConversation(): string | null {
  return activeConversationId
}
