"use client"

/**
 * Order chat card (Step 11, spec 2.1: order pages include chat).
 *
 * Renders the embedded ChatPanel once a conversation exists; before
 * that, a single "Start the order chat" button creates it (no rows are
 * written by mere page views — conversations appear on first intent).
 * The server passes the pre-loaded thread when it already exists.
 */
import * as React from "react"
import { useTransition } from "react"
import { toast } from "sonner"

import { startOrderChatAction, type ChatMessageDTO } from "@/app/actions/chat"
import { ChatPanel } from "@/components/chat/chat-panel"
import { Button } from "@/components/ui/button"
import { HugeiconsIcon } from "@hugeicons/react"
import { MessageSquareIcon } from "@hugeicons/core-free-icons"

export function OrderChatCard({
  orderId,
  orderNumber,
  orderHref,
  me,
  other,
  existing,
}: {
  orderId: string
  orderNumber: string
  orderHref: string
  me: { id: string; name: string }
  other: { name: string }
  existing: { conversationId: string; messages: ChatMessageDTO[]; hasMore: boolean } | null
}) {
  const [pending, startTransition] = useTransition()
  const [conversation, setConversation] = React.useState<string | null>(
    existing?.conversationId ?? null,
  )
  const [messages, setMessages] = React.useState<ChatMessageDTO[]>(existing?.messages ?? [])
  const [hasMore, setHasMore] = React.useState(existing?.hasMore ?? false)
  const [started, setStarted] = React.useState(existing !== null)

  function start() {
    startTransition(async () => {
      const res = await startOrderChatAction(orderId)
      if (res.ok) {
        setConversation(res.data.conversationId)
        setMessages([])
        setHasMore(false)
        setStarted(true)
      } else {
        toast.error(res.error)
      }
    })
  }

  if (!started) {
    return (
      <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
        <HugeiconsIcon icon={MessageSquareIcon} className="size-8 text-muted-foreground" aria-hidden />
        <p className="text-small text-muted-foreground">
          Questions about this order? Chat keeps everything — photos, decisions, timelines — in one place.
        </p>
        <Button onClick={start} disabled={pending} aria-busy={pending}>
          <HugeiconsIcon icon={MessageSquareIcon} className="size-4" aria-hidden />
          Start the order chat
        </Button>
      </div>
    )
  }

  return (
    <ChatPanel
      conversationId={conversation ?? `order-${orderId}`}
      me={me}
      other={other}
      initialMessages={messages}
      initialHasMore={hasMore}
      orderContext={{ number: orderNumber, href: orderHref }}
      embedded
    />
  )
}
