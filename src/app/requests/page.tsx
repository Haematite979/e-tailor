import type { Metadata } from "next"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { requireUser } from "@/lib/rbac"
import { HugeiconsIcon } from "@hugeicons/react"
import { Notebook02Icon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "My briefs" }

const STATUS_BADGE: Record<string, string> = {
  OPEN: "border-success/30 bg-success/10 text-success",
  AWARDED: "border-accent/40 bg-accent/10 text-accent-text",
  CLOSED: "bg-surface-2 text-muted-foreground border-border",
  EXPIRED: "bg-surface-2 text-muted-foreground border-border",
}

const STATUS_LABEL: Record<string, string> = {
  OPEN: "Open for bids",
  AWARDED: "Awarded",
  CLOSED: "Closed",
  EXPIRED: "Expired",
}

/**
 * The customer's side of the request board (D-112): briefs they posted,
 * their bid counts, and where each stands. The board itself lives at
 * /requests/new + the per-brief detail route.
 */
export default async function MyBriefsPage() {
  const user = await requireUser("/requests")

  const briefs = await db.customRequest.findMany({
    where: { customerId: user.id },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      title: true,
      status: true,
      budgetMinor: true,
      currency: true,
      deadline: true,
      expiresAt: true,
      createdAt: true,
      category: { select: { name: true } },
      _count: { select: { bids: { where: { status: "PENDING" } } } },
    },
  })

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-h2">My briefs</h1>
          <p className="text-body text-muted-foreground">
            Custom jobs you&apos;ve posted to the board — tailors bid, you award
            one, and it becomes a normal order.
          </p>
        </div>
        <Button asChild>
          <Link href="/requests/new">
            <HugeiconsIcon icon={Notebook02Icon} className="size-4" aria-hidden="true" /> Post a brief
          </Link>
        </Button>
      </header>

      {briefs.length === 0 ? (
        <div className="flex flex-col items-center gap-5 rounded-lg border border-dashed border-border bg-surface px-6 py-16 text-center">
          <span className="flex size-16 items-center justify-center rounded-full bg-surface-2 text-muted-foreground">
            <HugeiconsIcon icon={Notebook02Icon} className="size-7" aria-hidden="true" />
          </span>
          <div className="flex flex-col gap-1">
            <p className="font-display text-h3">No briefs yet</p>
            <p className="text-body text-muted-foreground">
              Can&apos;t find the exact service you need? Describe it once —
              let the tailors come to you.
            </p>
          </div>
          <Button asChild>
            <Link href="/requests/new">Post your first brief</Link>
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {briefs.map((brief) => {
            const daysLeft = Math.max(
              0,
              Math.ceil((brief.expiresAt.getTime() - Date.now()) / (24 * 3600_000)),
            )
            return (
              <li key={brief.id}>
                <Link
                  href={`/requests/${brief.id}`}
                  className="pressable block rounded-lg border border-border bg-surface transition-colors duration-150 ease-out hover:bg-accent/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <Card className="border-0 shadow-none">
                    <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
                      <div className="flex min-w-0 flex-col gap-1">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-display text-h4">{brief.title}</span>
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${STATUS_BADGE[brief.status] ?? STATUS_BADGE.CLOSED}`}
                          >
                            {STATUS_LABEL[brief.status] ?? brief.status}
                          </span>
                        </p>
                        <p className="text-small text-muted-foreground">
                          {brief.category.name} ·{" "}
                          {brief.budgetMinor != null
                            ? `budget around ${formatMoney(brief.budgetMinor, brief.currency)} · `
                            : ""}
                          {brief._count.bids} waiting bid{brief._count.bids === 1 ? "" : "s"}
                          {brief.status === "OPEN"
                            ? ` · closes in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`
                            : ""}
                        </p>
                      </div>
                      {brief.deadline ? (
                        <p className="text-small text-muted-foreground">
                          needed by{" "}
                          {new Intl.DateTimeFormat("en-NG", {
                            day: "numeric",
                            month: "short",
                          }).format(brief.deadline)}
                        </p>
                      ) : null}
                    </CardContent>
                  </Card>
                </Link>
              </li>
            )
          })}
        </ul>
      )}

      <p className="text-small text-muted-foreground">
        <Badge variant="outline" aria-hidden="true">
          tip
        </Badge>{" "}
        Briefs with inspiration photos get measurably more bids — a screenshot
        of the style is worth a paragraph.
      </p>
    </div>
  )
}
