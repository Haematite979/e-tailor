"use client"

/**
 * Header live badges (Step 11): the Messages icon and the notification
 * bell. Server-rendered counts come in as props; the shared SSE stream
 * keeps them live. The bell opens a Popover with the ten most recent
 * notifications (live-prepended) and a mark-all-read action.
 *
 * The Messages badge skips messages whose conversation is open on this
 * tab (the panel auto-marks them read — double-counting would flash).
 */
import Link from "next/link"
import { useCallback, useState } from "react"
import { toast } from "sonner"

import {
  getLiveBadgesAction,
  markAllNotificationsReadAction,
  type NotificationItemDTO,
} from "@/app/actions/notifications"
import { useLiveEvents, getActiveConversation, type ClientLiveEvent } from "@/lib/live-client"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { HugeiconsIcon } from "@hugeicons/react"
import { BellIcon, MessageSquareIcon, Tick02Icon } from "@hugeicons/core-free-icons"

function timeAgo(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return "just now"
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

export function LiveBadges({
  meId,
  initialUnreadMessages,
  initialUnreadNotifications,
  initialNotifications,
  messagesHref,
}: {
  meId: string
  initialUnreadMessages: number
  initialUnreadNotifications: number
  initialNotifications: NotificationItemDTO[]
  /** Role-aware: /messages for customers, /studio/messages for tailors. */
  messagesHref: string
}) {
  const [unreadMessages, setUnreadMessages] = useState(initialUnreadMessages)
  const [unreadNotifications, setUnreadNotifications] = useState(initialUnreadNotifications)
  const [notifications, setNotifications] = useState(initialNotifications)
  const [bellOpen, setBellOpen] = useState(false)

  const refetch = useCallback(async () => {
    const res = await getLiveBadgesAction()
    if (res.ok) {
      setUnreadMessages(res.data.unreadMessages)
      setUnreadNotifications(res.data.unreadNotifications)
      setNotifications(res.data.notifications)
    }
  }, [])

  const onEvent = useCallback(
    (event: ClientLiveEvent) => {
      switch (event.type) {
        case "message": {
          const { conversationId, authorId } = event.payload
          // Skip: own multi-tab echoes, and messages already on screen
          // (the open panel auto-marks them read).
          if (authorId === meId || getActiveConversation() === conversationId) return
          setUnreadMessages((n) => n + 1)
          break
        }
        case "notification": {
          const p = event.payload
          setUnreadNotifications((n) => n + 1)
          setNotifications((list) => [
            {
              id: p.id,
              type: p.type,
              title: p.title,
              body: p.body,
              href: p.href,
              readAt: null,
              createdAt: p.createdAt,
            },
            ...list,
          ].slice(0, 10))
          break
        }
        case "read": {
          // My own read clears this thread's messages from the badge;
          // the counterparty's read only flips ticks (ChatPanel handles).
          const { readerId, count } = event.payload
          if (readerId === meId) setUnreadMessages((n) => Math.max(0, n - count))
          break
        }
        case "typing": {
          break // typing dots live inside the open panel only
        }
        case "notifications-read": {
          setUnreadNotifications(0)
          setNotifications((list) => list.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })))
          break
        }
        case "reconnect": {
          void refetch()
          break
        }
      }
    },
    [meId, refetch],
  )
  useLiveEvents(onEvent)

  async function markAllRead() {
    const res = await markAllNotificationsReadAction()
    if (res.ok) {
      setUnreadNotifications(0)
      setNotifications((list) => list.map((n) => ({ ...n, readAt: new Date().toISOString() })))
    } else {
      toast.error(res.error)
    }
  }

  return (
    <>
      <Link
        href={messagesHref}
        aria-label={`Messages${unreadMessages > 0 ? ` — ${unreadMessages} unread` : ""}`}
        className="pressable relative flex size-11 items-center justify-center rounded-full text-muted-foreground transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-foreground"
      >
        <HugeiconsIcon icon={MessageSquareIcon} className="size-5" aria-hidden />
        {unreadMessages > 0 && (
          <span
            aria-hidden
            className={cn(
              "absolute right-1 top-1 flex min-w-5 items-center justify-center rounded-full bg-destructive px-1",
              "text-[11px] font-semibold leading-5 text-white",
            )}
          >
            {unreadMessages > 99 ? "99+" : unreadMessages}
          </span>
        )}
      </Link>

      <Popover open={bellOpen} onOpenChange={setBellOpen}>
        <PopoverTrigger
          aria-label={`Notifications${unreadNotifications > 0 ? ` — ${unreadNotifications} unread` : ""}`}
          className="pressable relative flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <HugeiconsIcon icon={BellIcon} className="size-5" aria-hidden />
          {unreadNotifications > 0 && (
            <span
              aria-hidden
              className={cn(
                "absolute right-1 top-1 flex min-w-5 items-center justify-center rounded-full bg-accent px-1",
                "text-[11px] font-semibold leading-5 text-accent-foreground",
              )}
            >
              {unreadNotifications > 99 ? "99+" : unreadNotifications}
            </span>
          )}
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 p-0">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <p className="text-small font-semibold">Notifications</p>
            {unreadNotifications > 0 && (
              <Button variant="ghost" size="sm" onClick={markAllRead} className="h-8 gap-1 px-2">
                <HugeiconsIcon icon={Tick02Icon} className="size-4" aria-hidden />
                Mark all read
              </Button>
            )}
          </div>
          <div className="max-h-80 overflow-y-auto">
            {notifications.length === 0 ? (
              <p className="px-4 py-8 text-center text-small text-muted-foreground">
                Nothing yet — order updates land here.
              </p>
            ) : (
              notifications.map((n) => {
                const inner = (
                  <div
                    className={cn(
                      "block border-b border-border px-4 py-3 last:border-b-0",
                      n.readAt ? "opacity-70" : "bg-accent/30",
                    )}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-small font-medium leading-snug">{n.title}</p>
                      <span className="shrink-0 text-micro text-muted-foreground">{timeAgo(n.createdAt)}</span>
                    </div>
                    <p className="mt-0.5 text-small text-muted-foreground">{n.body}</p>
                  </div>
                )
                return n.href ? (
                  <Link key={n.id} href={n.href} onClick={() => setBellOpen(false)} className="block">
                    {inner}
                  </Link>
                ) : (
                  <div key={n.id}>{inner}</div>
                )
              })
            )}
          </div>
        </PopoverContent>
      </Popover>
    </>
  )
}
