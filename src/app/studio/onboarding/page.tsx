import type { Metadata } from "next"
import { redirect } from "next/navigation"
import { OnboardingWizard, type WizardInitial } from "@/components/onboarding/wizard"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/rbac"
import type { WorkingHours } from "@/lib/kyc"
import { HugeiconsIcon } from "@hugeicons/react"
import { CheckmarkCircle02Icon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Become a tailor" }

/**
 * Tailor onboarding wizard (Step 5, spec 3.1). Loads the signed-in
 * user's draft (or rejected) application and the category list; every
 * step persists server-side so the wizard resumes where it stopped.
 *
 * Tailors who are already ACTIVE are sent to their studio; applications
 * under review see the frozen state instead of the form.
 */
export default async function StudioOnboardingPage() {
  const user = await requireUser("/studio/onboarding")

  const [tailor, categories] = await Promise.all([
    db.tailorProfile.findUnique({
      where: { userId: user.id },
      include: {
        kyc: true,
        bank: true,
        portfolio: { orderBy: { createdAt: "asc" } },
      },
    }),
    db.category.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, slug: true } }),
  ])

  if (tailor?.status === "ACTIVE" || tailor?.status === "SUSPENDED") {
    redirect("/studio")
  }

  if (tailor?.status === "PENDING_REVIEW") {
    return (
      <div className="mx-auto flex w-full max-w-[560px] flex-col items-center gap-4 px-4 py-16 text-center sm:px-6">
        <HugeiconsIcon icon={CheckmarkCircle02Icon} className="size-12 text-success" aria-hidden="true" />
        <h1 className="font-display text-h2">Your application is under review</h1>
        <p className="text-body text-muted-foreground">
          An admin is checking your documents now. This usually takes less
          than 24 hours — we&apos;ll text you the moment it&apos;s decided.
          You can keep browsing in the meantime.
        </p>
      </div>
    )
  }

  const initial: WizardInitial = {
    businessName: tailor?.businessName ?? "",
    bio: tailor?.bio ?? "",
    categoryIds: Array.isArray(tailor?.categoryIds) ? (tailor!.categoryIds as string[]) : [],
    address: tailor?.address ?? "",
    pin: tailor?.lat != null && tailor?.lng != null ? { lat: tailor.lat, lng: tailor.lng } : null,
    radiusKm: tailor?.serviceRadiusKm ?? null,
    workingHours: (tailor?.workingHours as WorkingHours | null) ?? {},
    portfolio: (tailor?.portfolio ?? []).map((p) => ({
      id: p.id,
      image: p.image,
      caption: p.caption ?? "",
    })),
    kycIdDocUrl: tailor?.kyc?.idDocUrl ?? null,
    kycSelfieUrl: tailor?.kyc?.selfieUrl ?? null,
    kycStatus: (tailor?.kyc?.status as WizardInitial["kycStatus"]) ?? null,
    kycRejection: tailor?.status === "REJECTED" ? (tailor?.kyc?.reason ?? null) : null,
    bank: tailor?.bank
      ? { bankCode: tailor.bank.bankCode, accountNumberLast4: tailor.bank.accountNumberLast4 }
      : null,
    status: tailor?.status ?? "DRAFT",
  }

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-2">
        <h1 className="font-display text-h2">
          {tailor ? "Finish your studio setup" : "Sell your craft on Fitisha"}
        </h1>
        <p className="text-body text-muted-foreground">
          {tailor
            ? "Pick up right where you stopped — every step is saved as you go."
            : "Six quick steps. Everything saves as you go, so you can stop and continue anytime."}
        </p>
      </header>

      <OnboardingWizard categories={categories} initial={initial} userName={user.name} />
    </div>
  )
}
