/**
 * /studio/messages/[id] — one conversation (tailor view, Step 11).
 * Same structural membership rule as the customer thread page: the
 * viewer must be this conversation's customer or tailor, else 404.
 */
import Link from "next/link"
import { notFound } from "next/navigation"

import { ChatPanel } from "@/components/chat/chat-panel"
import type { ChatMessageDTO } from "@/app/actions/chat"
import { db } from "@/lib/db"
import { signChatUrl } from "@/lib/storage"
import { requireUser } from "@/lib/rbac"

export const metadata = { title: "Conversation" }

const PAGE_SIZE = 50

export default async function StudioConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await requireUser(`/studio/messages/${id}`)

  const conv = await db.conversation.findFirst({
    where: { id, OR: [{ customerId: user.id }, { tailor: { userId: user.id } }] },
    select: {
      id: true,
      customerId: true,
      order: { select: { id: true, number: true } },
      listing: { select: { title: true } },
      tailor: { select: { businessName: true } },
      customer: { select: { name: true, phone: true } },
    },
  })
  if (!conv) notFound()

  const iAmCustomer = conv.customerId === user.id
  const otherName = iAmCustomer ? conv.tailor.businessName : (conv.customer.name ?? "Customer")

  const rows = await db.message.findMany({
    where: { conversationId: conv.id },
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

  const initialMessages: ChatMessageDTO[] = page.map((m) => ({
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
  }))

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <Link
        href="/studio/messages"
        className="mb-4 inline-flex items-center text-small font-medium text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground"
      >
        ← Studio messages
      </Link>
      <ChatPanel
        conversationId={conv.id}
        me={{ id: user.id, name: user.name ?? "You" }}
        other={{ name: otherName }}
        initialMessages={initialMessages}
        initialHasMore={hasMore}
        orderContext={conv.order ? { number: conv.order.number, href: `/studio/orders/${conv.order.id}` } : null}
        listingTitle={conv.listing?.title ?? null}
      />
    </div>
  )
}
