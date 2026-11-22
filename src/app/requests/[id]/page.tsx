import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { AwardBidButton, CloseRequestButton } from "@/components/requests/customer-actions"
import { BriefForm } from "@/components/requests/brief-form"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { measurementInfo } from "@/lib/catalog"
import { db } from "@/lib/db"
import { formatMoney, formatRating } from "@/lib/format"
import { requireUser } from "@/lib/rbac"
import type { FabricSourceChoice } from "@/lib/types"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BadgeCheckIcon,
  CalendarClockIcon,
  HandCoinsIcon,
  LockKeyholeIcon,
  RulerIcon,
  ShoppingBag01Icon,
  StarIcon,
} from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Brief" }

const FABRIC_LABEL: Record<FabricSourceChoice, string> = {
  CUSTOMER: "Customer supplies the fabric",
  TAILOR: "Tailor supplies the fabric",
  EITHER: "Fabric source open — bids may propose",
}

type MeasurementSnapshot = {
  label?: string
  unit?: string
  data?: Record<string, number | string>
}

export default async function BriefDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await requireUser(`/requests/${id}`)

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
      categoryId: true,
      category: { select: { name: true } },
      order: { select: { id: true, number: true, status: true } },
      bids: {
        orderBy: [{ status: "asc" }, { amountMinor: "asc" }],
        select: {
          id: true,
          amountMinor: true,
          currency: true,
          turnaroundDays: true,
          note: true,
          status: true,
          createdAt: true,
          tailor: {
            select: {
              slug: true,
              businessName: true,
              ratingAvg: true,
              ratingCount: true,
              verifiedAt: true,
            },
          },
        },
      },
    },
  })
  if (!brief || brief.customerId !== user.id) notFound()

  const refImages = Array.isArray(brief.refImages) ? (brief.refImages as string[]) : []
  const isFinal = brief.status !== "OPEN"
  const pendingCount = brief.bids.filter((b) => b.status === "PENDING").length
  const measurement = (brief.measurements ?? null) as MeasurementSnapshot | null

  const [categories, profiles] = await Promise.all([
    db.category.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, parentId: true },
    }),
    db.measurementProfile.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "asc" },
      select: { id: true, label: true },
    }),
  ])

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-6 px-4 py-10 sm:px-6">
      <p className="text-small text-muted-foreground">
        <Link
          href="/requests"
          className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          My briefs
        </Link>{" "}
        / {brief.title}
      </p>

      {brief.status === "AWARDED" && brief.order ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-accent/40 bg-accent/10 p-4" role="status">
          <div>
            <p className="font-semibold text-foreground">Bid awarded — order {brief.order.number}</p>
            <p className="text-small text-muted-foreground">
              The winning tailor now confirms the job from their studio. You&apos;ll pay into escrow
              once they accept.
            </p>
          </div>
          <Button asChild size="sm">
            <Link href={`/account/orders/${brief.order.id}`}>
              <HugeiconsIcon icon={ShoppingBag01Icon} className="size-4" aria-hidden="true" /> Go to the order
            </Link>
          </Button>
        </div>
      ) : null}
      {brief.status === "CLOSED" ? (
        <div className="rounded-md border border-border bg-surface-2 p-4 text-small text-muted-foreground" role="status">
          This brief was closed without an award. Post a new brief anytime — the tailors on it were
          notified.
        </div>
      ) : null}
      {brief.status === "EXPIRED" ? (
        <div className="rounded-md border border-border bg-surface-2 p-4 text-small text-muted-foreground" role="status">
          The 14-day board window lapsed with no award — nothing was charged. Post it again with
          tweaks (a tighter budget or photos help).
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
                {new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short" }).format(
                  brief.createdAt,
                )}
              </p>
            </div>
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                brief.status === "OPEN"
                  ? "border-success/30 bg-success/10 text-success"
                  : "bg-surface-2 text-muted-foreground border-border"
              }`}
            >
              {brief.status === "OPEN"
                ? `Open — closes ${new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short" }).format(brief.expiresAt)}`
                : brief.status === "AWARDED"
                  ? "Awarded"
                  : brief.status === "CLOSED"
                    ? "Closed"
                    : "Expired"}
            </span>
          </div>

          <p className="whitespace-pre-line text-body text-foreground">{brief.description}</p>

          <div className="flex flex-wrap gap-2 text-small">
            {brief.budgetMinor != null ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2.5 py-1">
                <HugeiconsIcon icon={HandCoinsIcon} className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Budget around <strong className="tabular-nums">{formatMoney(brief.budgetMinor, brief.currency)}</strong>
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
              <HugeiconsIcon icon={RulerIcon} className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {FABRIC_LABEL[(brief.fabricSource as FabricSourceChoice) ?? "EITHER"]}
            </span>
            {measurement ? (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2.5 py-1">
                <HugeiconsIcon icon={LockKeyholeIcon} className="size-3.5 text-muted-foreground" aria-hidden="true" />
                Measurements attached — only you see them until you award
              </span>
            ) : null}
          </div>

          {refImages.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {refImages.map((url) => (
                <li key={url}>
                  <img
                    src={url}
                    alt="Inspiration for this brief"
                    className="size-24 rounded-md border border-border object-cover"
                  />
                </li>
              ))}
            </ul>
          ) : null}

          {measurement?.data ? (
            <details className="rounded-md border border-border bg-surface-2 p-3">
              <summary className="cursor-pointer text-small font-medium">
                Attached measurements ({measurement.label ?? "snapshot"})
              </summary>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-small sm:grid-cols-3">
                {Object.entries(measurement.data).map(([key, value]) => (
                  <div key={key} className="flex justify-between gap-2">
                    <dt className="text-muted-foreground">{measurementInfo(key).label}</dt>
                    <dd className="tabular-nums">
                      {value}
                      {measurement.unit === "cm" && typeof value === "number" ? " cm" : ""}
                    </dd>
                  </div>
                ))}
              </dl>
            </details>
          ) : null}

          {!isFinal ? (
            <details className="border-t border-border pt-3">
              <summary className="cursor-pointer text-small font-medium text-accent-text">
                Edit this brief
              </summary>
              <div className="mt-4">
                <BriefForm
                  mode="edit"
                  requestId={brief.id}
                  categories={categories.filter((c) => c.parentId == null)}
                  profiles={profiles}
                  initial={{
                    title: brief.title,
                    description: brief.description,
                    categoryId: brief.categoryId,
                    budgetMinor: brief.budgetMinor,
                    deadlineDate: brief.deadline
                      ? new Intl.DateTimeFormat("en-CA", {
                          year: "numeric",
                          month: "2-digit",
                          day: "2-digit",
                        }).format(brief.deadline)
                      : null,
                    fabricSource: (brief.fabricSource as FabricSourceChoice) ?? "EITHER",
                    refImages,
                    measurementProfileId:
                      measurement && typeof measurement === "object" && "sourceProfileId" in measurement
                        ? ((measurement.sourceProfileId as string | null) ?? null)
                        : null,
                  }}
                />
              </div>
            </details>
          ) : null}
        </CardContent>
      </Card>

      {/* --- Bids ----------------------------------------------------------- */}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-h3">
            Bids{" "}
            <span className="text-muted-foreground">
              ({pendingCount} waiting)
            </span>
          </h2>
          {brief.status === "OPEN" ? <CloseRequestButton requestId={brief.id} /> : null}
        </div>

        {brief.bids.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-surface px-6 py-10 text-center">
            <p className="font-display text-h4">No bids yet</p>
            <p className="mt-1 text-small text-muted-foreground">
              Matching tailors were notified when you posted. Bids typically land within a day or
              two — you&apos;ll get a notification for each one.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-3">
            {brief.bids.map((bid) => (
              <li key={bid.id}>
                <Card
                  className={
                    bid.status === "ACCEPTED"
                      ? "border-accent/50"
                      : bid.status !== "PENDING"
                        ? "opacity-60"
                        : undefined
                  }
                >
                  <CardContent className="flex flex-col gap-3 p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex flex-col gap-1">
                        <p className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/tailors/${bid.tailor.slug}`}
                            className="font-semibold text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            {bid.tailor.businessName}
                          </Link>
                          {bid.tailor.verifiedAt ? (
                            <Badge className="border-success/30 bg-success/10 text-success">
                              <HugeiconsIcon icon={BadgeCheckIcon} aria-hidden="true" /> Verified
                            </Badge>
                          ) : null}
                          <span className="flex items-center gap-1 text-small text-muted-foreground">
                            <HugeiconsIcon icon={StarIcon} className="size-3.5 text-warning" aria-hidden="true" />
                            {bid.tailor.ratingCount > 0
                              ? `${formatRating(bid.tailor.ratingAvg)} (${bid.tailor.ratingCount})`
                              : "New studio"}
                          </span>
                        </p>
                        <p className="text-small text-muted-foreground">
                          {bid.turnaroundDays} day{bid.turnaroundDays === 1 ? "" : "s"} turnaround
                        </p>
                      </div>
                      <p className="font-display text-h3 tabular-nums">
                        {formatMoney(bid.amountMinor, bid.currency)}
                      </p>
                    </div>

                    {bid.note ? (
                      <p className="whitespace-pre-line rounded-md bg-surface-2 p-3 text-small text-foreground">
                        {bid.note}
                      </p>
                    ) : null}

                    {bid.status === "PENDING" && brief.status === "OPEN" ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                        <p className="text-xs text-muted-foreground">
                          Awarding creates a real order — you pay into escrow only after{" "}
                          {bid.tailor.businessName} accepts.
                        </p>
                        <AwardBidButton
                          requestId={brief.id}
                          bidId={bid.id}
                          studioName={bid.tailor.businessName}
                          amount={formatMoney(bid.amountMinor, bid.currency)}
                        />
                      </div>
                    ) : null}
                    {bid.status === "ACCEPTED" ? (
                      <p className="text-small font-medium text-accent-text">Awarded — the order is live</p>
                    ) : null}
                    {bid.status === "DECLINED" ? (
                      <p className="text-small text-muted-foreground">Not chosen</p>
                    ) : null}
                    {bid.status === "WITHDRAWN" ? (
                      <p className="text-small text-muted-foreground">Withdrawn by the studio</p>
                    ) : null}
                  </CardContent>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
