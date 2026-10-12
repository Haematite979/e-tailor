"use server"

/**
 * Admin KYC review actions (Step 5, spec 3.12).
 *
 * Spec: "KYC review with side-by-side ID/selfie, reason codes for
 * rejection" + "audit log of every admin action".
 *
 * approve → KycSubmission APPROVED + TailorProfile ACTIVE + verifiedAt
 *           (the Verified badge appears only after KYC approval, 3.8)
 * reject  → KycSubmission REJECTED (reason code + note) + TailorProfile
 *           REJECTED; the tailor can edit and resubmit
 *
 * Every action re-checks the ADMIN role against the database (Section
 * 13 — no stale-JWT trust) and writes an audit row.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser, hasRole } from "@/lib/rbac"
import { formatRejection, KYC_REJECT_REASONS, type KycRejectCode } from "@/lib/kyc"

type ActionResult = { ok: true } | { ok: false; error: string }

async function requireAdmin(): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }
  if (!hasRole(user, "ADMIN")) return { ok: false, error: "Admins only." }
  return { ok: true, userId: user.id }
}

async function pendingSubmission(kycId: string) {
  const submission = await db.kycSubmission.findUnique({
    where: { id: kycId },
    include: { tailor: { select: { id: true, status: true, businessName: true } } },
  })
  if (!submission) return null
  if (submission.status !== "PENDING") return null
  return submission
}

export async function approveKycAction(kycId: string): Promise<ActionResult> {
  const gate = await requireAdmin()
  if (!gate.ok) return { ok: false, error: gate.error }
  if (typeof kycId !== "string" || !kycId) return { ok: false, error: "Missing submission." }

  const submission = await pendingSubmission(kycId)
  if (!submission) return { ok: false, error: "That submission isn't in the queue." }

  const now = new Date()
  await db.$transaction([
    db.kycSubmission.update({
      where: { id: submission.id },
      data: { status: "APPROVED", reviewedBy: gate.userId, reviewedAt: now, reason: null },
    }),
    db.tailorProfile.update({
      where: { id: submission.tailorId },
      data: { status: "ACTIVE", verifiedAt: now },
    }),
  ])

  await logAudit(gate.userId, "admin.kyc.approve", submission.tailorId, {
    kycId: submission.id,
    businessName: submission.tailor.businessName,
  })
  revalidatePath("/admin/kyc")
  revalidatePath("/admin")
  revalidatePath("/studio")
  return { ok: true }
}

const rejectSchema = z.object({
  kycId: z.string().min(1),
  code: z.string().refine(
    (c) => KYC_REJECT_REASONS.some((r) => r.code === c),
    { message: "Pick a reason code." },
  ),
  note: z.string().trim().max(300, "Keep the note under 300 characters.").optional().default(""),
})

export async function rejectKycAction(input: unknown): Promise<ActionResult> {
  const gate = await requireAdmin()
  if (!gate.ok) return { ok: false, error: gate.error }

  const parsed = rejectSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message }

  const submission = await pendingSubmission(parsed.data.kycId)
  if (!submission) return { ok: false, error: "That submission isn't in the queue." }

  const now = new Date()
  await db.$transaction([
    db.kycSubmission.update({
      where: { id: submission.id },
      data: {
        status: "REJECTED",
        reviewedBy: gate.userId,
        reviewedAt: now,
        reason: formatRejection(parsed.data.code as KycRejectCode, parsed.data.note),
      },
    }),
    db.tailorProfile.update({
      where: { id: submission.tailorId },
      data: { status: "REJECTED" },
    }),
  ])

  await logAudit(gate.userId, "admin.kyc.reject", submission.tailorId, {
    kycId: submission.id,
    businessName: submission.tailor.businessName,
    code: parsed.data.code,
    note: parsed.data.note,
  })
  revalidatePath("/admin/kyc")
  revalidatePath("/admin")
  revalidatePath("/studio")
  return { ok: true }
}
