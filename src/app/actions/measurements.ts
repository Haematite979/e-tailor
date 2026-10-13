"use server"

/**
 * Measurement profile actions (Step 8, spec 3.4): saved profiles per
 * customer ("Me", "Husband", "Daughter"), cm/in toggle, versioned —
 * snapshots are frozen into the order at checkout and never silently
 * overwritten.
 *
 * Security (Section 13): session re-checked on every call; ownership is
 * structural (userId in the WHERE clause); values are canonical cm with
 * a plausible body-measurement range; text-kind fields are rejected —
 * they belong to the order, not the profile.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/rbac"
import { MAX_LENGTH_CM, MIN_LENGTH_CM } from "@/lib/measurements"

export type MeasurementActionResult =
  | { ok: true; id: string }
  | { ok: false; error: string; field?: string }

const dataSchema = z.record(
  z.string().min(1).max(40),
  z.number().min(MIN_LENGTH_CM).max(MAX_LENGTH_CM),
)

const profileSchema = z.object({
  id: z.string().min(6).max(40).nullable(),
  label: z
    .string()
    .trim()
    .min(1, "Give the profile a name — “Me”, “Husband”, “Daughter”…")
    .max(40),
  unit: z.enum(["cm", "in"]),
  data: dataSchema,
})

export async function saveMeasurementProfileAction(
  input: unknown,
): Promise<MeasurementActionResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const parsed = profileSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: issue.message, field: String(issue.path[0] ?? "") }
  }
  const { id, label, unit, data } = parsed.data

  const entries = Object.entries(data)
  if (entries.length === 0) {
    return { ok: false, error: "Fill in at least one measurement.", field: "data" }
  }

  // Labels are unique per customer (case-insensitive) so the checkout
  // picker stays unambiguous. SQLite has no insensitive mode — the
  // per-user profile list is tiny, compare in JS.
  const mine = await db.measurementProfile.findMany({
    where: { userId: user.id },
    select: { id: true, label: true },
  })
  const clash = mine.find(
    (p) => p.label.toLowerCase() === label.toLowerCase() && p.id !== id,
  )
  if (clash) {
    return { ok: false, error: `You already have a profile named “${label}”.`, field: "label" }
  }

  if (id) {
    const existing = await db.measurementProfile.findFirst({
      where: { id, userId: user.id },
      select: { id: true, version: true },
    })
    if (!existing) return { ok: false, error: "Profile not found." }

    await db.measurementProfile.update({
      where: { id: existing.id },
      data: {
        label,
        unit,
        data,
        version: existing.version + 1, // never silently overwrite (spec 3.4)
      },
    })
    await logAudit(user.id, "measurement.update", `measurement:${existing.id}`, {
      label,
      fields: entries.length,
    })
    revalidatePath("/account/measurements")
    revalidatePath("/account")
    return { ok: true, id: existing.id }
  }

  const created = await db.measurementProfile.create({
    data: { userId: user.id, label, unit, data, version: 1 },
    select: { id: true },
  })
  await logAudit(user.id, "measurement.create", `measurement:${created.id}`, {
    label,
    fields: entries.length,
  })
  revalidatePath("/account/measurements")
  revalidatePath("/account")
  return { ok: true, id: created.id }
}

export async function deleteMeasurementProfileAction(
  id: string,
): Promise<MeasurementActionResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const existing = await db.measurementProfile.findFirst({
    where: { id, userId: user.id },
    select: { id: true, label: true },
  })
  if (!existing) return { ok: false, error: "Profile not found." }

  // Orders keep their frozen snapshot — deleting a profile never
  // touches past orders (spec 3.4).
  await db.measurementProfile.delete({ where: { id: existing.id } })
  await logAudit(user.id, "measurement.delete", `measurement:${existing.id}`, {
    label: existing.label,
  })
  revalidatePath("/account/measurements")
  revalidatePath("/account")
  return { ok: true, id: existing.id }
}
