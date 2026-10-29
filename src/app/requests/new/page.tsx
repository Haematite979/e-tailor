import type { Metadata } from "next"
import Link from "next/link"

import { BriefForm } from "@/components/requests/brief-form"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/rbac"

export const metadata: Metadata = { title: "Post a brief" }

/**
 * Brief composer (D-112). Any signed-in user can post — a brief is how a
 * customer with no listing in mind starts a job. The board closes itself
 * after 14 days (REQUEST_EXPIRY_DAYS) if no bid is awarded.
 */
export default async function NewBriefPage() {
  const user = await requireUser("/requests/new")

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

  // Top-level categories only for the picker (children inherit the job's
  // nature; the brief description carries the nuance).
  const topLevel = categories.filter((c) => c.parentId == null)

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-1">
        <p className="text-small text-muted-foreground">
          <Link
            href="/requests"
            className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            My briefs
          </Link>{" "}
          / post a new one
        </p>
        <h1 className="font-display text-h2">Describe what you need made</h1>
        <p className="text-body text-muted-foreground">
          One brief, every matching tailor sees it, you pick the bid you like.
          Nothing is charged until you award a bid AND the tailor accepts.
        </p>
      </header>

      <div className="rounded-lg border border-border bg-surface p-5 sm:p-6">
        <BriefForm mode="create" categories={topLevel} profiles={profiles} />
      </div>
    </div>
  )
}
