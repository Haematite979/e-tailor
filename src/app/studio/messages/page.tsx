/**
 * /studio/messages — the tailor's inbox (Step 11, spec 2.1 "studio
 * dashboard" routes). Threads where the signed-in user's ACTIVE tailor
 * profile is the tailor. The studio layout already requires a session;
 * this page additionally requires an active studio.
 */
import Link from "next/link"

import { ConversationsList, type ConversationRow } from "@/components/chat/conversations-list"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/rbac"

export const metadata = { title: "Studio messages" }

export default async function StudioMessagesPage() {
  const user = await requireUser("/studio/messages")

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true, status: true },
  })
  if (!tailor || tailor.status !== "ACTIVE") {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
        <h1 className="font-display text-h2">Studio messages</h1>
        <p className="mt-2 text-small text-muted-foreground">
          Your studio isn't active yet — messages arrive once you're taking orders.
        </p>
      </div>
    )
  }

  const convs = await db.conversation.findMany({
    where: { tailorId: tailor.id },
    orderBy: { updatedAt: "desc" },
    take: 50,
    select: {
      id: true,
      updatedAt: true,
      order: { select: { number: true, status: true } },
      listing: { select: { title: true } },
      customer: { select: { name: true, phone: true } },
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
    href: `/studio/messages/${c.id}`,
    otherName: c.customer.name ?? c.customer.phone ?? "Customer",
    contextLabel: c.order
      ? `Order ${c.order.number} · ${c.order.status.replaceAll("_", " ").toLowerCase()}`
      : c.listing
        ? `Inquiry — “${c.listing.title}”`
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
            Customer inquiries and order chats for your studio.
          </p>
        </div>
        <Link
          href="/studio/orders"
          className="text-small font-medium text-accent-text underline-offset-4 transition-colors duration-150 ease-out hover:underline"
        >
          Go to orders →
        </Link>
      </div>
      <ConversationsList
        rows={rows}
        emptyTitle="No messages yet"
        emptyBody="When customers inquire about your services or place orders, their chats appear here."
      />
    </div>
  )
}
