import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { KycReviewPanel } from "@/components/admin/kyc-review-panel"
import { db } from "@/lib/db"
import { bankName } from "@/lib/banks"

import { signKycUrl } from "@/lib/storage"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowLeft02Icon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "KYC review" }

/**
 * Admin KYC review detail (Step 5, spec 3.12): side-by-side ID/selfie
 * via short-lived signed URLs (the file route audit-logs every view),
 * tailor context, bank details, approve / reject-with-reason-codes.
 * The /admin layout enforces the ADMIN role.
 */
export default async function AdminKycReviewPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params

  const submission = await db.kycSubmission.findUnique({
    where: { id },
    include: {
      tailor: {
        select: {
          id: true,
          businessName: true,
          bio: true,
          address: true,
          lat: true,
          lng: true,
          serviceRadiusKm: true,
          categoryIds: true,
          workingHours: true,
          createdAt: true,
          user: { select: { name: true, phone: true, email: true } },
          bank: true,
          portfolio: { orderBy: { createdAt: "asc" } },
        },
      },
    },
  })

  if (!submission || submission.status !== "PENDING") notFound()

  const categoryIds = Array.isArray(submission.tailor.categoryIds)
    ? (submission.tailor.categoryIds as string[])
    : []
  const categories = categoryIds.length
    ? await db.category.findMany({ where: { id: { in: categoryIds } }, select: { name: true } })
    : []

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex items-center gap-3">
        <Link
          href="/admin/kyc"
          className="flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
          aria-label="Back to the queue"
        >
          <HugeiconsIcon icon={ArrowLeft02Icon} className="size-5" aria-hidden="true" />
        </Link>
        <div>
          <h1 className="font-display text-h2">{submission.tailor.businessName}</h1>
          <p className="text-small text-muted-foreground">
            Submitted{" "}
            {new Date(submission.submittedAt).toLocaleString("en-NG", {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </p>
        </div>
      </div>

      <KycReviewPanel
        kycId={submission.id}
        businessName={submission.tailor.businessName}
        idDocUrl={signKycUrl(submission.idDocUrl)}
        selfieUrl={signKycUrl(submission.selfieUrl)}
        context={{
          applicant: submission.tailor.user.name,
          phone: submission.tailor.user.phone,
          address: submission.tailor.address,
          coordinates:
            submission.tailor.lat != null && submission.tailor.lng != null
              ? `${submission.tailor.lat.toFixed(4)}, ${submission.tailor.lng.toFixed(4)}`
              : null,
          radiusKm: submission.tailor.serviceRadiusKm,
          categories: categories.map((c) => c.name).join(", "),
          bank: submission.tailor.bank
            ? `${bankName(submission.tailor.bank.bankCode)} ···· ${submission.tailor.bank.accountNumberLast4}`
            : null,
          portfolioCount: submission.tailor.portfolio.length,
          bio: submission.tailor.bio,
        }}
      />
    </div>
  )
}
