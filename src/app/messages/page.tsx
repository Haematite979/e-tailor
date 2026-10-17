/**
 * /messages — the customer's conversation inbox (Step 11, spec 2.1).
 * Threads where this user is the customer: order chats + pre-order
 * inquiries they started. Studio-side threads live at /studio/messages.
 */
import Link from "next/link"

import { ConversationsList, type ConversationRow } from "@/components/chat/conversations-list"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/rbac"

export const metadata = { title: "Messages" }

export default async function MessagesPage() {
  const user = await requireUser("/messages")

  const convs = await db.conversation.findMany({
    where: { customerId: user.id },
    orderBy: { updatedAt: "desc" },
    take: 50,
    select: {
      id: true,
      updatedAt: true,
      order: { select: { number: true, status: true } },
      listing: { select: { title: true } },
      tailor: { select: { businessName: true } },
      messages: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { body: true, createdAt: true },
      },
      _count: { select: { messages: { where: { authorId: { not: user.id }, readAt: null } } } },
    },
  })

  const rows: ConversationRow[] = convs.map((c) => ({
    id: c.id,
    href: `/messages/${c.id}`,
    otherName: c.tailor.businessName,
    contextLabel: c.order
      ? `Order ${c.order.number} · ${c.order.status.replaceAll("_", " ").toLowerCase()}`
      : c.listing
        ? `About “${c.listing.title}”`
        : null,
    lastPreview: c.messages[0]?.body ?? null,
    lastAt: c.messages[0]?.createdAt.toISOString() ?? c.updatedAt.toISOString(),
    unread: c._count.messages,
  }))

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-h2">Messages</h1>
          <p className="mt-1 text-small text-muted-foreground">
            Order chats and inquiries with your tailors.
          </p>
        </div>
        <Link
          href="/#tailors"
          className="text-small font-medium text-accent-text underline-offset-4 transition-colors duration-150 ease-out hover:underline"
        >
          Find a tailor →
        </Link>
      </div>
      <ConversationsList
        rows={rows}
        emptyTitle="No conversations yet"
        emptyBody="Message a tailor from their storefront or a service page — order chats also appear here once placed."
      />
    </div>
  )
}
