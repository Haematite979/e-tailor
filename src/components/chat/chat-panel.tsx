"use client"

/**
 * Chat panel (Step 11, spec 3.7 + Section 9 "Chat" spec):
 * - live messages enter with a 150ms fade/translate; HISTORY never
 *   animates (no class on server-rendered/loaded-older rows)
 * - scroll anchoring: stick to the bottom when the user is there, show a
 *   "new messages" pill when they scrolled up
 * - image attachments upload via /api/uploads (kind=chat) and open in
 *   the shared lightbox from the thumbnail origin
 * - read receipts: single tick (sent) → double tick (read) driven by the
 *   SSE `read` event; opening the panel auto-marks the thread read
 * - typing indicator: throttled 3s pings, 4s client-side expiry, never
 *   persisted
 * - optimistic sends with a pending style; server echo dedupes by id
 * - "Load older" pages history 50 at a time (virtualization deferred —
 *   logged in DECISIONS)
 */
import * as React from "react"
import { toast } from "sonner"

import {
  fetchNewerMessagesAction,
  fetchOlderMessagesAction,
  markReadAction,
  sendMessageAction,
  typingAction,
  type ChatMessageDTO,
} from "@/app/actions/chat"
import { Lightbox, type LightboxImage } from "@/components/storefront/lightbox"
import { Button } from "@/components/ui/button"
import { useLiveEvents, setActiveConversation, type ClientLiveEvent } from "@/lib/live-client"
import { cn } from "@/lib/utils"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, Image01Icon, LoaderCircleIcon, Sent02Icon, Tick02Icon, TickDouble02Icon } from "@hugeicons/core-free-icons"

export type ChatPanelProps = {
  conversationId: string
  me: { id: string; name: string }
  other: { name: string }
  initialMessages: ChatMessageDTO[]
  initialHasMore: boolean
  orderContext?: { number: string; href: string } | null
  listingTitle?: string | null
  /** Compact height when embedded on an order page. */
  embedded?: boolean
}

type PendingAttachment = { url: string; name: string }

function timeLabel(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  const sameDay = d.toDateString() === today.toDateString()
  return sameDay
    ? d.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString("en-NG", { dateStyle: "medium" })
}

export function ChatPanel({
  conversationId,
  me,
  other,
  initialMessages,
  initialHasMore,
  orderContext = null,
  listingTitle = null,
  embedded = false,
}: ChatPanelProps) {
  const [messages, setMessages] = React.useState<ChatMessageDTO[]>(initialMessages)
  const [hasMore, setHasMore] = React.useState(initialHasMore)
  const [loadingOlder, setLoadingOlder] = React.useState(false)
  const [sending, setSending] = React.useState(false)
  const [text, setText] = React.useState("")
  const [pendingUploads, setPendingUploads] = React.useState<PendingAttachment[]>([])
  const [uploadingCount, setUploadingCount] = React.useState(0)
  const [otherTyping, setOtherTyping] = React.useState(false)
  const [warning, setWarning] = React.useState<string | null>(null)
  const [newBelow, setNewBelow] = React.useState(false)
  const [lightbox, setLightbox] = React.useState<{ images: LightboxImage[]; index: number; rect: DOMRect | null } | null>(null)

  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement | null>(null)
  const lastTypingSent = React.useRef(0)
  const typingTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const nearBottom = React.useRef(true)
  /** Only live/optimistic rows get the entry animation — history never
   *  animates (spec Section 9: "no animation when loading history"). */
  const liveIds = React.useRef<Set<string>>(new Set())

  const newestIso = messages.length > 0 ? messages[messages.length - 1].createdAt : null

  const scrollToBottom = React.useCallback((smooth = false) => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? "smooth" : "auto" })
    nearBottom.current = true
    setNewBelow(false)
  }, [])

  // Register as the active conversation so header badges don't count
  // messages rendered on screen here.
  React.useEffect(() => {
    setActiveConversation(conversationId)
    return () => setActiveConversation(null)
  }, [conversationId])

  // Initial scroll to the newest message — instantly, no animation.
  React.useEffect(() => {
    scrollToBottom(false)
  }, [scrollToBottom])

  // Opening the panel reads the thread (receipts for the other side).
  React.useEffect(() => {
    const unread = initialMessages.some((m) => m.authorId !== me.id && m.readAt === null)
    if (unread) void markReadAction(conversationId)
     
  }, [conversationId])

  // --- SSE ---------------------------------------------------------------

  const onEvent = React.useCallback(
    (event: ClientLiveEvent) => {
      if (event.type === "message") {
        const p = event.payload
        if (p.conversationId !== conversationId) return
        setMessages((list) => {
          if (list.some((m) => m.id === p.id)) return list // dedupe own echo
          liveIds.current.add(p.id)
          return [
            ...list,
            {
              id: p.id,
              conversationId: p.conversationId,
              authorId: p.authorId,
              authorName: p.authorName,
              body: p.body,
              attachments: p.attachments,
              readAt: null,
              createdAt: p.createdAt,
            },
          ]
        })
        if (p.authorId !== me.id) {
          // Read it while it's on screen and the tab is visible.
          if (document.visibilityState === "visible" && nearBottom.current) {
            void markReadAction(conversationId)
          }
          setOtherTyping(false)
        }
        if (nearBottom.current) {
          requestAnimationFrame(() => scrollToBottom(true))
        } else {
          setNewBelow(true)
        }
        return
      }
      if (event.type === "read") {
        if (event.payload.conversationId !== conversationId) return
        if (event.payload.readerId === me.id) return
        setMessages((list) =>
          list.map((m) =>
            m.authorId === me.id && m.readAt === null ? { ...m, readAt: event.payload.at } : m,
          ),
        )
        return
      }
      if (event.type === "typing") {
        if (event.payload.conversationId !== conversationId) return
        if (event.payload.from === me.id) return
        setOtherTyping(true)
        if (typingTimer.current) clearTimeout(typingTimer.current)
        typingTimer.current = setTimeout(() => setOtherTyping(false), 4000)
        return
      }
      if (event.type === "reconnect") {
        if (!newestIso) return
        void (async () => {
          const res = await fetchNewerMessagesAction(conversationId, newestIso)
          if (!res.ok) return
          const incoming = res.data.messages.filter((m) => !messages.some((x) => x.id === m.id))
          if (incoming.length === 0) return
          for (const m of incoming) liveIds.current.add(m.id)
          setMessages((list) => [...list, ...incoming.filter((m) => !list.some((x) => x.id === m.id))])
          if (nearBottom.current) requestAnimationFrame(() => scrollToBottom(true))
          else setNewBelow(true)
          if (document.visibilityState === "visible") void markReadAction(conversationId)
        })()
      }
    },
    [conversationId, me.id, messages, newestIso, scrollToBottom],
  )
  useLiveEvents(onEvent)

  // --- history ------------------------------------------------------------

  async function loadOlder() {
    if (loadingOlder || messages.length === 0) return
    setLoadingOlder(true)
    const el = scrollRef.current
    const prevHeight = el?.scrollHeight ?? 0
    const prevTop = el?.scrollTop ?? 0
    const res = await fetchOlderMessagesAction(conversationId, messages[0].createdAt)
    if (res.ok) {
      setMessages((list) => {
        const known = new Set(list.map((m) => m.id))
        return [...res.data.messages.filter((m) => !known.has(m.id)), ...list]
      })
      setHasMore(res.data.hasMore)
      // Keep the viewport anchored where it was.
      requestAnimationFrame(() => {
        if (!el) return
        el.scrollTop = prevTop + (el.scrollHeight - prevHeight)
      })
    } else {
      toast.error(res.error)
    }
    setLoadingOlder(false)
  }

  // --- attachments ----------------------------------------------------------

  async function uploadFiles(files: FileList | null) {
    if (!files || files.length === 0) return
    const room = 4 - pendingUploads.length
    const list = Array.from(files).slice(0, Math.max(0, room))
    if (list.length === 0) {
      toast.error("Up to 4 photos per message.")
      return
    }
    setUploadingCount((n) => n + list.length)
    for (const file of list) {
      try {
        const form = new FormData()
        form.set("kind", "chat")
        form.set("file", file)
        const res = await fetch("/api/uploads", { method: "POST", body: form })
        const json = (await res.json()) as { url?: string; error?: string }
        if (!res.ok || !json.url) throw new Error(json.error ?? "Upload failed.")
        setPendingUploads((p) => [...p, { url: json.url!, name: file.name }])
      } catch (err) {
        toast.error(err instanceof Error ? err.message : "Upload failed.")
      } finally {
        setUploadingCount((n) => Math.max(0, n - 1))
      }
    }
    if (fileInputRef.current) fileInputRef.current.value = ""
  }

  // --- send -----------------------------------------------------------------

  async function send() {
    const body = text.trim()
    const attachments = pendingUploads.map((p) => p.url)
    if ((!body && attachments.length === 0) || sending) return
    setSending(true)
    const optimisticId = `pending-${Date.now()}`
    liveIds.current.add(optimisticId)
    const optimistic: ChatMessageDTO = {
      id: optimisticId,
      conversationId,
      authorId: me.id,
      authorName: me.name,
      body: body || "(photo)",
      attachments,
      readAt: null,
      createdAt: new Date().toISOString(),
    }
    setMessages((list) => [...list, optimistic])
    setText("")
    setPendingUploads([])
    setWarning(null)
    nearBottom.current = true
    requestAnimationFrame(() => scrollToBottom(true))

    const res = await sendMessageAction(conversationId, { body, attachments })
    if (res.ok) {
      const saved = res.data.message
      liveIds.current.delete(optimisticId)
      liveIds.current.add(saved.id)
      setMessages((list) =>
        list.some((m) => m.id === saved.id)
          ? list.filter((m) => m.id !== optimisticId) // SSE echo already landed
          : list.map((m) => (m.id === optimisticId ? saved : m)),
      )
      if (res.data.warned) {
        const { leakageBanner } = await import("@/lib/leakage")
        setWarning(leakageBanner(res.data.warned))
      } else {
        toast.success(`Message sent to ${other.name}`)
      }
    } else {
      setMessages((list) => list.filter((m) => m.id !== optimisticId))
      setText(body) // give the text back
      setPendingUploads(attachments.map((url, i) => ({ url, name: `photo-${i + 1}` })))
      toast.error(res.error)
    }
    setSending(false)
    textareaRef.current?.focus()
  }

  function onTextChange(value: string) {
    setText(value)
    const now = Date.now()
    if (value.trim() && now - lastTypingSent.current > 3000) {
      lastTypingSent.current = now
      void typingAction(conversationId)
    }
  }

  // --- render -----------------------------------------------------------------

  return (
    <div
      className={cn(
        "relative flex flex-col overflow-hidden rounded-xl border border-border bg-surface",
        embedded ? "h-[520px]" : "h-[min(72vh,720px)]",
      )}
    >
      {/* header strip */}
      <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-2/60 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-small font-semibold">{other.name}</p>
          <p className="truncate text-micro text-muted-foreground">
            {orderContext ? `Order ${orderContext.number}` : listingTitle ? `About “${listingTitle}”` : "Conversation"}
            {otherTyping ? " · typing…" : ""}
          </p>
        </div>
        {orderContext && (
          <Button variant="ghost" size="sm" asChild className="h-9 shrink-0">
            <a href={orderContext.href}>View order</a>
          </Button>
        )}
      </div>

      {/* messages */}
      <div
        ref={scrollRef}
        className="relative flex-1 space-y-1 overflow-y-auto px-4 py-3"
        onScroll={(e) => {
          const el = e.currentTarget
          nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
          if (nearBottom.current) setNewBelow(false)
        }}
      >
        {hasMore && (
          <div className="pb-2 text-center">
            <Button variant="ghost" size="sm" onClick={loadOlder} disabled={loadingOlder} className="h-9">
              {loadingOlder && <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden />}
              Load older messages
            </Button>
          </div>
        )}

        {messages.map((m) => {
          const mine = m.authorId === me.id
          const pending = m.id.startsWith("pending-")
          return (
            <div key={m.id} className={cn("flex w-full", mine ? "justify-end" : "justify-start")}>
              <div
                className={cn(
                  "max-w-[85%] rounded-2xl px-3.5 py-2 sm:max-w-[70%]",
                  mine
                    ? "rounded-br-md bg-accent text-accent-foreground"
                    : "rounded-bl-md bg-surface-2 text-foreground",
                  pending && "opacity-60",
                  liveIds.current.has(m.id) && "msg-in",
                )}
              >
                {m.body !== "(photo)" && (
                  <p className="whitespace-pre-wrap break-words text-small leading-relaxed">{m.body}</p>
                )}
                {m.attachments.length > 0 && (
                  <div className={cn("grid gap-1", m.attachments.length > 1 ? "grid-cols-2" : "grid-cols-1")}>
                    {m.attachments.map((url, i) => (
                      <button
                        key={url}
                        type="button"
                        className="pressable overflow-hidden rounded-lg"
                        aria-label="Open photo"
                        onClick={(e) =>
                          setLightbox({
                            images: m.attachments.map((u) => ({ url: u, alt: "Chat photo" })),
                            index: i,
                            rect: e.currentTarget.getBoundingClientRect(),
                          })
                        }
                      >
                        { }
                        <img
                          src={url}
                          alt="Chat photo"
                          loading="lazy"
                          className="h-28 w-full object-cover sm:h-32"
                        />
                      </button>
                    ))}
                  </div>
                )}
                <p
                  className={cn(
                    "mt-1 flex items-center justify-end gap-1 text-micro",
                    mine ? "text-accent-foreground/70" : "text-muted-foreground",
                  )}
                >
                  {timeLabel(m.createdAt)}
                  {mine &&
                    (pending ? null : m.readAt ? (
                      <HugeiconsIcon icon={TickDouble02Icon} className="size-3.5" aria-label="Read" />
                    ) : (
                      <HugeiconsIcon icon={Tick02Icon} className="size-3.5" aria-label="Sent" />
                    ))}
                </p>
              </div>
            </div>
          )
        })}

        {otherTyping && (
          <div className="flex justify-start">
            <div className="msg-in flex items-center gap-1 rounded-2xl rounded-bl-md bg-surface-2 px-3.5 py-2.5" aria-live="polite">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="size-1.5 rounded-full bg-muted-foreground/60"
                  style={{ animation: `typing-dot 1.2s ${i * 0.15}s ease-in-out infinite` }}
                />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* new-messages pill */}
      {newBelow && (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          className="pressable absolute bottom-24 left-1/2 z-10 -translate-x-1/2 rounded-full bg-foreground px-3 py-1.5 text-micro font-medium text-background shadow-md"
        >
          New messages ↓
        </button>
      )}

      {/* leakage nudge (calm, dismisses on next send) */}
      {warning && (
        <div className="border-t border-warning/40 bg-warning/10 px-4 py-2.5" role="status">
          <div className="flex items-start justify-between gap-2">
            <p className="text-small text-foreground/90">{warning}</p>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => setWarning(null)}
              className="pressable -m-1 rounded-md p-1 text-muted-foreground"
            >
              <HugeiconsIcon icon={Cancel01Icon} className="size-4" aria-hidden />
            </button>
          </div>
        </div>
      )}

      {/* composer */}
      <div className="border-t border-border bg-surface-2/40 px-3 py-2.5">
        {pendingUploads.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {pendingUploads.map((p) => (
              <div key={p.url} className="relative">
                { }
                <img src={p.url} alt={p.name} className="size-14 rounded-lg object-cover" />
                <button
                  type="button"
                  aria-label={`Remove ${p.name}`}
                  onClick={() => setPendingUploads((list) => list.filter((x) => x.url !== p.url))}
                  className="pressable absolute -right-1.5 -top-1.5 rounded-full bg-foreground p-0.5 text-background"
                >
                  <HugeiconsIcon icon={Cancel01Icon} className="size-3.5" aria-hidden />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => void uploadFiles(e.target.files)}
          />
          <Button
            variant="ghost"
            size="icon"
            className="size-11 shrink-0 rounded-full"
            aria-label="Attach photos"
            disabled={pendingUploads.length >= 4 || uploadingCount > 0}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploadingCount > 0 ? (
              <HugeiconsIcon icon={LoaderCircleIcon} className="size-5 animate-spin" aria-hidden />
            ) : (
              <HugeiconsIcon icon={Image01Icon} className="size-5" aria-hidden />
            )}
          </Button>
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => onTextChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault()
                void send()
              }
            }}
            rows={1}
            placeholder={`Message ${other.name}…`}
            aria-label={`Message ${other.name}`}
            className="max-h-32 min-h-11 flex-1 resize-none rounded-2xl border border-border bg-surface px-3.5 py-2.5 text-small outline-none transition-colors duration-150 ease-out placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
          <Button
            size="icon"
            className="size-11 shrink-0 rounded-full"
            aria-label="Send message"
            disabled={sending || uploadingCount > 0 || (text.trim().length === 0 && pendingUploads.length === 0)}
            onClick={() => void send()}
          >
            <HugeiconsIcon icon={Sent02Icon} className="size-5" aria-hidden />
          </Button>
        </div>
      </div>

      {lightbox && (
        <Lightbox
          images={lightbox.images}
          index={lightbox.index}
          originRect={lightbox.rect}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  )
}
