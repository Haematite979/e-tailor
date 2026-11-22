import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { BidForm, WithdrawBidButton } from "@/components/requests/bid-form"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { requireUser } from "@/lib/rbac"
import type { FabricSourceChoice } from "@/lib/types"
import { HugeiconsIcon } from "@hugeicons/react"
import { BadgeCheckIcon, CalendarClockIcon, HandCoinsIcon, LockKeyholeIcon, TrophyIcon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Brief" }

const FABRIC_LABEL: Record<FabricSourceChoice, string> = {
  CUSTOMER: "Customer supplies the fabric",
  TAILOR: "Tailor supplies the fabric",
  EITHER: "Fabric source open — your bid can propose",
}

/**
 * A brief as the tailor sees it (D-112): the public details, the competition
 * as a COUNT (identities and prices of rival bids stay private until the
 * award — poaching-safe), and this studio's bid panel.
 */
export default async function StudioBriefPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await requireUser(`/studio/requests/${id}`)

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true, status: true },
  })
  if (!tailor) notFound()

  const brief = await db.customRequest.findUnique({
    where: { id },
    select: {
      id: true,
      customerId: true,
      title: true,
      description: true,
      status: true,
      budgetMinor: true,
      currency: true,
      deadline: true,
      fabricSource: true,
      refImages: true,
      measurements: true,
      expiresAt: true,
      createdAt: true,
      category: { select: { name: true } },
      orderId: true,
      _count: { select: { bids: true } },
    },
  })
  if (!brief) notFound()

  // A tailor reading their own posted brief gets bounced to the customer view.
  if (brief.customerId === user.id) notFound()

  const myBid = await db.bid.findUnique({
    where: { requestId_tailorId: { requestId: brief.id, tailorId: tailor.id } },
    select: { id: true, amountMinor: true, currency: true, turnaroundDays: true, note: true, status: true },
  })

  const refImages = Array.isArray(brief.refImages) ? (brief.refImages as string[]) : []
  const hasMeasurements = brief.measurements != null
  const boardOpen = brief.status === "OPEN" && brief.expiresAt.getTime() > Date.now()

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-6 px-4 py-10 sm:px-6">
      <p className="text-small text-muted-foreground">
        <Link
          href="/studio/requests"
          className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Request board
        </Link>{" "}
        / {brief.title}
      </p>

      {myBid?.status === "ACCEPTED" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-accent/40 bg-accent/10 p-4" role="status">
          <div className="flex items-start gap-3">
            <HugeiconsIcon icon={TrophyIcon} className="mt-0.5 size-5 shrink-0 text-accent-text" aria-hidden="true" />
            <div className="text-small">
              <p className="font-semibold text-foreground">You won this brief</p>
              <p className="text-muted-foreground">
                The order is waiting on your acceptance — confirm the due date so the customer can pay.
              </p>
            </div>
          </div>
          {brief.orderId ? (
            <Button asChild size="sm">
              <Link href={`/studio/orders/${brief.orderId}`}>Open the order</Link>
            </Button>
          ) : null}
        </div>
      ) : null}
      {brief.status === "CLOSED" || brief.status === "EXPIRED" ? (
        <div className="rounded-md border border-border bg-surface-2 p-4 text-small text-muted-foreground" role="status">
          This brief is no longer open — the customer {brief.status === "CLOSED" ? "closed it" : "let it lapse"}{" "}
          without awarding.
        </div>
      ) : null}
      {brief.status === "AWARDED" && myBid?.status !== "ACCEPTED" ? (
        <div className="rounded-md border border-border bg-surface-2 p-4 text-small text-muted-foreground" role="status">
          Another studio won this brief.
        </div>
      ) : null}

      {/* --- The brief ------------------------------------------------------ */}
      <Card>
        <CardContent className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h1 className="font-display text-h3">{brief.title}</h1>
              <p className="text-small text-muted-foreground">
                {brief.category.name} · posted{" "}
                {new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short" }).format(brief.createdAt)}
                {" · "}
                {brief._count.bids} bid{brief._count.bids === 1 ? "" : "s"} so far
              </p>
            </div>
            {boardOpen ? (
              <span className="inline-flex items-center rounded-full border border-success/30 bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success">
                Open — closes{" "}
                {new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short" }).format(brief.expiresAt)}
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full border border-border bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                {brief.status === "AWARDED" ? "Awarded" : brief.status === "CLOSED" ? "Closed" : "Expired"}
              </span>
            )}
          </div>

          <p className="whitespace-pre-line text-body text-foreground">{brief.description}</p>

          <div className="flex flex-wrap gap-2 text-small">
            {brief.budgetMinor != null ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2.5 py-1">
                <HugeiconsIcon icon={HandCoinsIcon} className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Budget around{" "}
                <strong className="tabular-nums">{formatMoney(brief.budgetMinor, brief.currency)}</strong>
              </span>
            ) : null}
            {brief.deadline ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2.5 py-1">
                <HugeiconsIcon icon={CalendarClockIcon} className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Needed by{" "}
                <strong>
                  {new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", year: "numeric" }).format(
                    brief.deadline,
                  )}
                </strong>
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2.5 py-1">
              {FABRIC_LABEL[(brief.fabricSource as FabricSourceChoice) ?? "EITHER"]}
            </span>
            {hasMeasurements ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2.5 py-1">
                <HugeiconsIcon icon={LockKeyholeIcon} className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Measurements attached — unlocked if you win
              </span>
            ) : null}
          </div>

          {refImages.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {refImages.map((url) => (
                <li key={url}>
                  <img
                    src={url}
                    alt="Inspiration attached to this brief"
                    className="size-24 rounded-md border border-border object-cover"
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>

      {/* --- My bid --------------------------------------------------------- */}
      <section className="flex flex-col gap-3">
        <h2 className="font-display text-h3">My bid</h2>
        {myBid ? (
          <Card className={myBid.status === "ACCEPTED" ? "border-accent/50" : undefined}>
            <CardContent className="flex flex-col gap-3 p-5">
              {myBid.status === "PENDING" ? (
                <>
                  <p className="text-small text-muted-foreground">
                    Your bid is waiting — edit it anytime while the brief is open.
                  </p>
                  <BidForm
                    requestId={brief.id}
                    initial={{
                      amountMinor: myBid.amountMinor,
                      turnaroundDays: myBid.turnaroundDays,
                      note: myBid.note,
                    }}
                  />
                  <div className="border-t border-border pt-3">
                    <WithdrawBidButton requestId={brief.id} />
                  </div>
                </>
              ) : myBid.status === "ACCEPTED" ? (
                <p className="text-small text-accent-text">
                  Your bid of {formatMoney(myBid.amountMinor, myBid.currency)} was accepted — the order
                  carries the details now.
                </p>
              ) : myBid.status === "DECLINED" ? (
                <p className="text-small text-muted-foreground">
                  Your bid ({formatMoney(myBid.amountMinor, myBid.currency)}) wasn&apos;t chosen this time.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  <p className="text-small text-muted-foreground">You withdrew your earlier bid.</p>
                  {boardOpen && tailor.status === "ACTIVE" ? (
                    <BidForm requestId={brief.id} />
                  ) : null}
                </div>
              )}
            </CardContent>
          </Card>
        ) : boardOpen && tailor.status === "ACTIVE" ? (
          <Card>
            <CardContent className="p-5">
              <p className="mb-3 text-small text-muted-foreground">
                One bid per studio — you can refine it while the brief stays open.
              </p>
              <BidForm requestId={brief.id} />
            </CardContent>
          </Card>
        ) : (
          <div className="rounded-lg border border-dashed border-border bg-surface px-6 py-8 text-center text-small text-muted-foreground">
            {tailor.status !== "ACTIVE"
              ? "Bids unlock when your studio is active."
              : "This brief is no longer accepting bids."}
          </div>
        )}
      </section>
    </div>
  )
}
