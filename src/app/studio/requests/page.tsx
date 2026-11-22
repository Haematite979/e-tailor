import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { requireUser } from "@/lib/rbac"
import { HugeiconsIcon } from "@hugeicons/react"
import { Clock01Icon, InboxIcon, Notebook02Icon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Request board" }

const BID_STATUS_BADGE: Record<string, string> = {
  PENDING: "border-success/30 bg-success/10 text-success",
  ACCEPTED: "border-accent/40 bg-accent/10 text-accent-text",
  DECLINED: "bg-surface-2 text-muted-foreground border-border",
  WITHDRAWN: "bg-surface-2 text-muted-foreground border-border",
}

const BID_STATUS_LABEL: Record<string, string> = {
  PENDING: "Waiting",
  ACCEPTED: "You won this brief",
  DECLINED: "Not chosen",
  WITHDRAWN: "Withdrawn",
}

/**
 * The tailor's view of the request board (D-112): open briefs whose
 * category matches the studio's onboarding categories, plus every bid this
 * studio has placed and where it stands. Reading the board is free —
 * bidding requires an ACTIVE studio.
 */
export default async function RequestBoardPage() {
  const user = await requireUser("/studio/requests")

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true, status: true, categoryIds: true },
  })
  if (!tailor || tailor.status === "DRAFT" || tailor.status === "REJECTED") {
    redirect("/studio/onboarding")
  }
  const myCategories = Array.isArray(tailor.categoryIds) ? (tailor.categoryIds as string[]) : []

  const [openBriefs, myBids] = await Promise.all([
    db.customRequest.findMany({
      where: { status: "OPEN", expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        title: true,
        description: true,
        budgetMinor: true,
        currency: true,
        deadline: true,
        customerId: true,
        createdAt: true,
        expiresAt: true,
        category: { select: { id: true, name: true } },
        _count: { select: { bids: true } },
      },
    }),
    db.bid.findMany({
      where: { tailorId: tailor.id },
      orderBy: { updatedAt: "desc" },
      take: 20,
      select: {
        id: true,
        amountMinor: true,
        currency: true,
        turnaroundDays: true,
        status: true,
        request: {
          select: { id: true, title: true, status: true, category: { select: { name: true } } },
        },
      },
    }),
  ])

  const board = openBriefs.filter(
    (brief) =>
      brief.customerId !== user.id &&
      myCategories.includes(brief.category.id) === true,
  )

  const boardLocked = tailor.status !== "ACTIVE"

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Request board</h1>
        <p className="text-body text-muted-foreground">
          Customers describe what they need made — bid on the briefs that fit
          your craft. Win one and it becomes a normal order.
        </p>
      </header>

      {boardLocked ? (
        <div className="flex items-start gap-3 rounded-md border border-warning/40 bg-warning/10 p-4" role="status">
          <HugeiconsIcon icon={Clock01Icon} className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
          <div className="text-small">
            <p className="font-semibold text-foreground">Bids are locked until your studio is active</p>
            <p className="text-muted-foreground">
              {tailor.status === "PENDING_REVIEW"
                ? "An admin is reviewing your application — usually under 24 hours. Browse freely meanwhile."
                : "Your studio is suspended — contact the platform admin about reinstatement."}
            </p>
          </div>
        </div>
      ) : null}

      <section className="flex flex-col gap-3">
        <h2 className="font-display text-h3">
          Open briefs <span className="text-muted-foreground">({board.length})</span>
        </h2>
        {board.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border bg-surface px-6 py-12 text-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-surface-2 text-muted-foreground">
              <HugeiconsIcon icon={InboxIcon} className="size-6" aria-hidden="true" />
            </span>
            <div className="flex flex-col gap-1">
              <p className="font-display text-h4">Nothing open in your categories right now</p>
              <p className="text-small text-muted-foreground">
                New briefs notify you the moment they land. Widening your
                categories in onboarding shows you more of the board.
              </p>
            </div>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {board.map((brief) => (
              <li key={brief.id}>
                <Link
                  href={`/studio/requests/${brief.id}`}
                  className="pressable block rounded-lg border border-border bg-surface transition-colors duration-150 ease-out hover:bg-accent/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <Card className="border-0 shadow-none">
                    <CardContent className="flex flex-wrap items-start justify-between gap-3 p-4 sm:p-5">
                      <div className="flex min-w-0 flex-col gap-1">
                        <p className="font-display text-h4">{brief.title}</p>
                        <p className="line-clamp-2 text-small text-muted-foreground">
                          {brief.description}
                        </p>
                        <p className="text-small text-muted-foreground">
                          {brief.category.name} · {brief._count.bids} bid
                          {brief._count.bids === 1 ? "" : "s"} so far
                          {brief.deadline
                            ? ` · needed by ${new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short" }).format(brief.deadline)}`
                            : ""}
                        </p>
                      </div>
                      {brief.budgetMinor != null ? (
                        <p className="text-small text-muted-foreground">
                          budget ~{" "}
                          <span className="tnum font-semibold text-foreground">
                            {formatMoney(brief.budgetMinor, brief.currency)}
                          </span>
                        </p>
                      ) : null}
                    </CardContent>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {myBids.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-h3">My bids</h2>
          <ul className="flex flex-col gap-3">
            {myBids.map((bid) => (
              <li key={bid.id}>
                <Link
                  href={`/studio/requests/${bid.request.id}`}
                  className="pressable block rounded-lg border border-border bg-surface transition-colors duration-150 ease-out hover:bg-accent/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <Card className="border-0 shadow-none">
                    <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
                      <div className="flex min-w-0 flex-col gap-1">
                        <p className="flex flex-wrap items-center gap-2">
                          <span className="truncate font-display text-h4">{bid.request.title}</span>
                          <span
                            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${BID_STATUS_BADGE[bid.status] ?? BID_STATUS_BADGE.DECLINED}`}
                          >
                            {BID_STATUS_LABEL[bid.status] ?? bid.status}
                          </span>
                        </p>
                        <p className="text-small text-muted-foreground">
                          {bid.request.category.name} · your offer{" "}
                          {formatMoney(bid.amountMinor, bid.currency)} · {bid.turnaroundDays} day
                          {bid.turnaroundDays === 1 ? "" : "s"}
                        </p>
                      </div>
                      {bid.status === "ACCEPTED" ? (
                        <Badge className="border-accent/40 bg-accent/10 text-accent-text">
                          <HugeiconsIcon icon={Notebook02Icon} aria-hidden="true" /> Check the order
                        </Badge>
                      ) : null}
                    </CardContent>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}
