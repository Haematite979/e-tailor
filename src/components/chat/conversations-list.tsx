import Link from "next/link"
import { cn } from "@/lib/utils"
import { HugeiconsIcon } from "@hugeicons/react"
import { MessageSquareIcon } from "@hugeicons/core-free-icons"

/**
 * Conversation list rows (Step 11). Presentational + server-rendered;
 * live updates arrive by re-navigation (the header badge is the live
 * surface) — no animation on this list per Section 9 "data tables".
 */
export type ConversationRow = {
  id: string
  href: string
  otherName: string
  contextLabel: string | null
  lastPreview: string | null
  lastAt: string | null
  unread: number
}

function timeLabel(iso: string): string {
  const d = new Date(iso)
  const today = new Date()
  if (d.toDateString() === today.toDateString()) {
    return d.toLocaleTimeString("en-NG", { hour: "numeric", minute: "2-digit" })
  }
  const days = Math.floor((today.getTime() - d.getTime()) / 86_400_000)
  if (days < 7) return d.toLocaleDateString("en-NG", { weekday: "short" })
  return d.toLocaleDateString("en-NG", { dateStyle: "medium" })
}

export function ConversationsList({
  rows,
  emptyTitle,
  emptyBody,
}: {
  rows: ConversationRow[]
  emptyTitle: string
  emptyBody: string
}) {
  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-14 text-center">
        <HugeiconsIcon icon={MessageSquareIcon} className="size-8 text-muted-foreground" aria-hidden />
        <p className="text-body font-medium">{emptyTitle}</p>
        <p className="max-w-sm text-small text-muted-foreground">{emptyBody}</p>
      </div>
    )
  }

  return (
    <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
      {rows.map((row) => (
        <li key={row.id}>
          <Link
            href={row.href}
            className="flex items-center gap-3 px-4 py-3.5 transition-colors duration-150 ease-out hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
          >
            <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-accent text-small font-semibold text-accent-foreground">
              {row.otherName.slice(0, 2).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-small font-semibold">{row.otherName}</span>
                {row.lastAt && (
                  <span className="shrink-0 text-micro text-muted-foreground">{timeLabel(row.lastAt)}</span>
                )}
              </span>
              {row.contextLabel && (
                <span className="mt-0.5 block truncate text-micro text-muted-foreground">
                  {row.contextLabel}
                </span>
              )}
              <span
                className={cn(
                  "mt-0.5 block truncate text-small",
                  row.unread > 0 ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                {row.lastPreview ?? "No messages yet"}
              </span>
            </span>
            {row.unread > 0 && (
              <span
                aria-hidden
                className="flex min-w-6 shrink-0 items-center justify-center rounded-full bg-destructive px-1.5 text-micro font-semibold leading-6 text-white"
              >
                {row.unread > 99 ? "99+" : row.unread}
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  )
}
