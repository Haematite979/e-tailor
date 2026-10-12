"use server"

/**
 * Tailor onboarding actions (Step 5, spec 3.1).
 *
 * Security posture (Section 13):
 * - every action re-authenticates via the session and re-reads roles
 *   from the DB; the target TailorProfile is always addressed by
 *   `userId` — row-level ownership is structural, not filtered
 * - every input is zod-validated server-side
 * - status transitions: the wizard only edits DRAFT or REJECTED studios;
 *   PENDING_REVIEW is frozen until an admin rules, ACTIVE/SUSPENDED are
 *   managed from Studio settings (later step)
 * - each save is audit-logged
 *
 * Drafts persist per step so the wizard can be resumed (Section 10:
 * "multi-step forms … persist state").
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser, type SessionUser } from "@/lib/rbac"
import type { Role } from "@/lib/types"
import { NG_BANKS } from "@/lib/banks"
import { deleteStored, FILENAME_RE } from "@/lib/storage"

type ActionResult = { ok: true } | { ok: false; error: string; field?: string }
type AddItemResult = { ok: true; id: string } | { ok: false; error: string }

const PROFILE_URL_RE = /^\/api\/files\/portfolio\/[a-f0-9]{32}\.(jpg|png|webp)$/
const KYC_DOC_RE = /^\/api\/files\/kyc\/[a-f0-9]{32}\.(jpg|png|webp|pdf)$/
const KYC_IMAGE_RE = /^\/api\/files\/kyc\/[a-f0-9]{32}\.(jpg|png|webp)$/

/** Nigeria's bounding box — generous, but keeps pins on the map sane. */
const NG_LAT = { min: 3.5, max: 14.5 }
const NG_LNG = { min: 2.0, max: 15.5 }

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const

async function currentUser(): Promise<SessionUser | null> {
  return getCurrentUser()
}

async function myTailor(userId: string) {
  return db.tailorProfile.findUnique({
    where: { userId },
    include: { kyc: true, bank: true, _count: { select: { portfolio: true } } },
  })
}

/** Wizard-editable statuses: not yet reviewed, or rejected (resubmit). */
function wizardEditable(status: string): boolean {
  return status === "DRAFT" || status === "REJECTED"
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
  return base || "studio"
}

async function uniqueSlug(base: string): Promise<string> {
  let candidate = base
  for (let i = 2; i < 50; i++) {
    const clash = await db.tailorProfile.findUnique({ where: { slug: candidate } })
    if (!clash) return candidate
    candidate = `${base}-${i}`
  }
  return `${base}-${Date.now().toString(36)}`
}

/** Grant the TAILOR role (idempotent) — roles live in the DB, not the JWT. */
async function ensureTailorRole(user: SessionUser): Promise<void> {
  const roles = user.roles as Role[]
  if (roles.includes("TAILOR")) return
  await db.user.update({
    where: { id: user.id },
    data: { roles: [...roles, "TAILOR"] },
  })
}

// ---------------------------------------------------------------------------
// Step 1 — basics
// ---------------------------------------------------------------------------

const basicsSchema = z.object({
  businessName: z.string().trim().min(3, "Business name needs at least 3 characters.").max(80),
  bio: z
    .string()
    .trim()
    .min(40, "Tell customers a bit more — at least 40 characters.")
    .max(1000, "Keep the bio under 1000 characters."),
  categoryIds: z.array(z.string().min(1)).min(1, "Pick at least one category.").max(8),
})

export async function saveBasicsAction(input: unknown): Promise<ActionResult> {
  const user = await currentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const parsed = basicsSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: issue.message, field: String(issue.path[0] ?? "") }
  }
  const { businessName, bio, categoryIds } = parsed.data

  const validCategories = await db.category.findMany({
    where: { id: { in: categoryIds } },
    select: { id: true },
  })
  if (validCategories.length !== new Set(categoryIds).size) {
    return { ok: false, error: "One of those categories no longer exists.", field: "categoryIds" }
  }

  const existing = await myTailor(user.id)
  if (existing && !wizardEditable(existing.status)) {
    return {
      ok: false,
      error:
        existing.status === "PENDING_REVIEW"
          ? "Your application is under review — we'll text you when it's decided."
          : "Your studio is live. Edit your profile from Studio settings.",
    }
  }

  if (existing) {
    await db.tailorProfile.update({
      where: { userId: user.id },
      data: { businessName, bio, categoryIds },
    })
  } else {
    const slug = await uniqueSlug(slugify(businessName))
    await db.tailorProfile.create({
      data: {
        userId: user.id,
        slug,
        businessName,
        bio,
        categoryIds,
        status: "DRAFT",
      },
    })
    await ensureTailorRole(user)
  }

  await logAudit(user.id, "onboarding.basics", user.id, { businessName })
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Step 2 — location, radius, working hours
// ---------------------------------------------------------------------------

const hoursSchema = z.object({
  mon: hoursSlot(),
  tue: hoursSlot(),
  wed: hoursSlot(),
  thu: hoursSlot(),
  fri: hoursSlot(),
  sat: hoursSlot(),
  sun: hoursSlot(),
})

function hoursSlot() {
  return z
    .object({ open: z.string().regex(TIME_RE), close: z.string().regex(TIME_RE) })
    .refine((s) => s.open < s.close, { message: "Closing time must be after opening." })
    .nullish()
    .transform((v) => v ?? null)
}

const locationSchema = z.object({
  address: z.string().trim().min(5, "Where is your workshop?").max(200),
  lat: z.number().min(NG_LAT.min).max(NG_LAT.max),
  lng: z.number().min(NG_LNG.min).max(NG_LNG.max),
  radiusKm: z.number().int().min(1).max(100),
  workingHours: hoursSchema,
})

export async function saveLocationAction(input: unknown): Promise<ActionResult> {
  const user = await currentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const parsed = locationSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: issue.message, field: String(issue.path[0] ?? "") }
  }

  const existing = await myTailor(user.id)
  if (!existing) return { ok: false, error: "Finish the first step before this one." }
  if (!wizardEditable(existing.status)) return { ok: false, error: "This application is locked." }

  await db.tailorProfile.update({
    where: { userId: user.id },
    data: {
      address: parsed.data.address,
      lat: parsed.data.lat,
      lng: parsed.data.lng,
      serviceRadiusKm: parsed.data.radiusKm,
      workingHours: parsed.data.workingHours,
    },
  })

  await logAudit(user.id, "onboarding.location", existing.id, { radiusKm: parsed.data.radiusKm })
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Step 3 — portfolio items (created/removed as photos upload)
// ---------------------------------------------------------------------------

const addPortfolioSchema = z.object({
  url: z.string().regex(PROFILE_URL_RE, "Upload the photo first."),
  caption: z.string().trim().max(200).optional().default(""),
})

export async function addPortfolioItemAction(input: unknown): Promise<AddItemResult> {
  const user = await currentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const parsed = addPortfolioSchema.safeParse(input)
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0].message }
  }

  const existing = await myTailor(user.id)
  if (!existing) return { ok: false, error: "Finish the first step before this one." }
  if (!wizardEditable(existing.status)) return { ok: false, error: "This application is locked." }
  if (existing._count.portfolio >= 30) {
    return { ok: false, error: "Portfolio is full (30 photos)." }
  }

  const created = await db.portfolioItem.create({
    data: {
      tailorId: existing.id,
      image: parsed.data.url,
      caption: parsed.data.caption,
    },
    select: { id: true },
  })
  return { ok: true, id: created.id }
}

export async function removePortfolioItemAction(itemId: string): Promise<ActionResult> {
  const user = await currentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }
  if (typeof itemId !== "string" || !itemId) return { ok: false, error: "Missing item." }

  // Ownership: the item must belong to THIS user's profile.
  const item = await db.portfolioItem.findFirst({
    where: { id: itemId, tailor: { userId: user.id } },
  })
  if (!item) return { ok: false, error: "That photo is already gone." }

  await db.portfolioItem.delete({ where: { id: item.id } })
  if (PROFILE_URL_RE.test(item.image)) {
    const name = item.image.split("/").pop()!
    if (FILENAME_RE.test(name)) await deleteStored("portfolio", name)
  }
  return { ok: true }
}

const captionSchema = z.object({
  id: z.string().min(1),
  caption: z.string().trim().max(200, "Captions max out at 200 characters."),
})

export async function updatePortfolioCaptionAction(input: unknown): Promise<ActionResult> {
  const user = await currentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const parsed = captionSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

  // Ownership: the item must belong to THIS user's profile.
  const item = await db.portfolioItem.findFirst({
    where: { id: parsed.data.id, tailor: { userId: user.id } },
  })
  if (!item) return { ok: false, error: "That photo is already gone." }

  await db.portfolioItem.update({
    where: { id: item.id },
    data: { caption: parsed.data.caption },
  })
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Step 4 — KYC documents (stored privately; DRAFT until final submit)
// ---------------------------------------------------------------------------

const kycSchema = z
  .object({
    idDocUrl: z.string().regex(KYC_DOC_RE).nullish(),
    selfieUrl: z.string().regex(KYC_IMAGE_RE).nullish(),
  })
  .refine((v) => v.idDocUrl || v.selfieUrl, { message: "Nothing to save yet." })

/**
 * Persists whichever KYC references are provided (uploads save the
 * moment they land — Section 10 state persistence); the final submit
 * re-validates that both documents exist.
 */
export async function saveKycAction(input: unknown): Promise<ActionResult> {
  const user = await currentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const parsed = kycSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: issue.message, field: String(issue.path[0] ?? "") }
  }
  const { idDocUrl, selfieUrl } = parsed.data

  const existing = await myTailor(user.id)
  if (!existing) return { ok: false, error: "Finish the first step before this one." }
  if (!wizardEditable(existing.status)) return { ok: false, error: "This application is locked." }

  await db.kycSubmission.upsert({
    where: { tailorId: existing.id },
    create: {
      tailorId: existing.id,
      idDocUrl: idDocUrl ?? "",
      selfieUrl: selfieUrl ?? "",
      status: "DRAFT",
    },
    update: {
      ...(idDocUrl ? { idDocUrl } : {}),
      ...(selfieUrl ? { selfieUrl } : {}),
      status: "DRAFT",
      reason: null,
      reviewedBy: null,
      reviewedAt: null,
    },
  })

  await logAudit(user.id, "onboarding.kyc", existing.id, {})
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Step 5 — payout bank account
// ---------------------------------------------------------------------------

const bankSchema = z.object({
  bankCode: z.string().refine((c) => NG_BANKS.some((b) => b.code === c), {
    message: "Pick your bank from the list.",
  }),
  accountNumber: z.string().regex(/^\d{10}$/, "Nigerian account numbers are 10 digits."),
  accountName: z.string().trim().min(3, "Account name is required.").max(100),
})

export async function saveBankAction(input: unknown): Promise<ActionResult> {
  const user = await currentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const parsed = bankSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: issue.message, field: String(issue.path[0] ?? "") }
  }

  const existing = await myTailor(user.id)
  if (!existing) return { ok: false, error: "Finish the first step before this one." }
  if (!wizardEditable(existing.status)) return { ok: false, error: "This application is locked." }

  await db.bankAccount.upsert({
    where: { tailorId: existing.id },
    create: {
      tailorId: existing.id,
      bankCode: parsed.data.bankCode,
      accountNumberLast4: parsed.data.accountNumber.slice(-4),
      providerRecipientCode: "", // created by the payment provider (Step 9)
    },
    update: {
      bankCode: parsed.data.bankCode,
      accountNumberLast4: parsed.data.accountNumber.slice(-4),
    },
  })

  await logAudit(user.id, "onboarding.bank", existing.id, { bankCode: parsed.data.bankCode })
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Final — submit for review
// ---------------------------------------------------------------------------

export async function submitForReviewAction(): Promise<ActionResult> {
  const user = await currentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const existing = await myTailor(user.id)
  if (!existing) return { ok: false, error: "Complete the wizard first." }
  if (existing.status === "PENDING_REVIEW") {
    return { ok: false, error: "Your application is already under review." }
  }
  if (existing.status === "ACTIVE" || existing.status === "SUSPENDED") {
    return { ok: false, error: "Your studio is already live." }
  }

  if (!existing.businessName || !existing.bio) {
    return { ok: false, error: "Add your business name and bio (step 1).", field: "basics" }
  }
  if (!Array.isArray(existing.categoryIds) || existing.categoryIds.length === 0) {
    return { ok: false, error: "Pick at least one category (step 1).", field: "basics" }
  }
  if (!existing.address || existing.lat == null || existing.lng == null) {
    return { ok: false, error: "Set your workshop location on the map (step 2).", field: "location" }
  }
  if (existing._count.portfolio < 5) {
    return {
      ok: false,
      error: `Add at least 5 portfolio photos — you have ${existing._count.portfolio}.`,
      field: "portfolio",
    }
  }
  if (!existing.kyc || !existing.kyc.idDocUrl || !existing.kyc.selfieUrl) {
    return { ok: false, error: "Upload your ID document and selfie (step 4).", field: "kyc" }
  }
  if (!existing.bank) {
    return { ok: false, error: "Add your payout bank account (step 5).", field: "bank" }
  }

  await db.$transaction([
    db.tailorProfile.update({
      where: { id: existing.id },
      data: { status: "PENDING_REVIEW" },
    }),
    db.kycSubmission.update({
      where: { tailorId: existing.id },
      data: { status: "PENDING", submittedAt: new Date(), reason: null },
    }),
  ])

  await logAudit(user.id, "onboarding.submitted", existing.id, {})
  revalidatePath("/studio")
  revalidatePath("/admin/kyc")
  return { ok: true }
}
