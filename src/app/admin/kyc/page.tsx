import type { Metadata } from "next"
import Link from "next/link"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { db } from "@/lib/db"
import { HugeiconsIcon } from "@hugeicons/react"
import { Clock01Icon, FileCheckIcon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "KYC verification queue" }

/**
 * Admin KYC queue (Step 5, spec 3.12). The /admin layout enforces the
 * ADMIN role against the DB; this page only needs the data. Only PENDING
 * submissions are listed — DRAFTs aren't submitted yet, decided ones
 * move to history (a later admin step adds filters).
 */
export default async function AdminKycQueuePage() {
  const queue = await db.kycSubmission.findMany({
    where: { status: "PENDING" },
    orderBy: { submittedAt: "asc" },
    include: {
      tailor: {
        select: {
          id: true,
          businessName: true,
          address: true,
          createdAt: true,
          user: { select: { name: true, phone: true } },
        },
      },
    },
  })

  return (
    <div className="flex w-full flex-col gap-6 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-h2">Verification queue</h1>
          <p className="text-body text-muted-foreground">
            {queue.length === 0
              ? "No applications waiting — nice and clear."
              : `${queue.length} application${queue.length === 1 ? "" : "s"} waiting for review.`}
          </p>
        </div>
        <Badge variant="outline" className="gap-1.5">
          <HugeiconsIcon icon={Clock01Icon} className="size-3.5" aria-hidden="true" />
          Oldest first
        </Badge>
      </header>

      {queue.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <HugeiconsIcon icon={FileCheckIcon} className="size-10 text-muted-foreground" aria-hidden="true" />
            <p className="text-body text-muted-foreground">
              New applications land here the moment tailors submit them.
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {queue.map((submission) => (
            <li key={submission.id}>
              <Link
                href={`/admin/kyc/${submission.id}`}
                className="block rounded-lg focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
              >
                <Card className="transition-colors duration-150 hover:border-primary/50">
                  <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
                    <div className="flex min-w-0 flex-col gap-1">
                      <p className="truncate text-body font-semibold text-foreground">
                        {submission.tailor.businessName}
                      </p>
                      <p className="truncate text-small text-muted-foreground">
                        {submission.tailor.user.name} · {submission.tailor.user.phone}
                      </p>
                      <p className="truncate text-small text-muted-foreground">
                        {submission.tailor.address}
                      </p>
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="text-right">
                        <p className="text-small text-muted-foreground">Submitted</p>
                        <p className="text-small font-medium tabular-nums text-foreground">
                          {new Date(submission.submittedAt).toLocaleDateString("en-NG", {
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </p>
                      </div>
                      <Button asChild size="sm" variant="secondary">
                        <span>Review</span>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
