"use server"

/**
 * Favorite toggle actions (Step 7, spec 3.3 "Save/favorite tailors and
 * listings"). Optimistic UI lives in SaveButton; these actions are the
 * source of truth. Anonymous visitors are redirected by the client to
 * sign-in before the action ever fires, and the session check here is
 * the server-side wall either way.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { getCurrentUser } from "@/lib/rbac"

const targetSchema = z.object({
  kind: z.enum(["tailor", "listing"]),
  id: z.string().min(1).max(64),
})

export type ToggleResult =
  | { ok: true; saved: boolean }
  | { ok: false; error: string; code: "UNAUTHENTICATED" | "NOT_FOUND" | "BAD_INPUT" }

export async function toggleFavorite(input: unknown): Promise<ToggleResult> {
  const parsed = targetSchema.safeParse(input)
  if (!parsed.success) return { ok: false, error: "Invalid request.", code: "BAD_INPUT" }
  const { kind, id } = parsed.data

  let user
  try {
    user = await getCurrentUser()
  } catch {
    user = null
  }
  if (!user) {
    return { ok: false, error: "Sign in to save tailors and services.", code: "UNAUTHENTICATED" }
  }

  // The target must exist and be publicly visible (ACTIVE tailor; active
  // listing on an ACTIVE tailor) — favorites are a public-catalogue
  // feature, not a way to probe hidden rows.
  if (kind === "tailor") {
    const t = await db.tailorProfile.findFirst({
      where: { id, status: "ACTIVE" },
      select: { id: true },
    })
    if (!t) return { ok: false, error: "Tailor not found.", code: "NOT_FOUND" }
  } else {
    const l = await db.listing.findFirst({
      where: { id, active: true, tailor: { status: "ACTIVE" } },
      select: { id: true },
    })
    if (!l) return { ok: false, error: "Service not found.", code: "NOT_FOUND" }
  }

  const where =
    kind === "tailor" ? { userId: user.id, tailorId: id } : { userId: user.id, listingId: id }

  const existing = await db.favorite.findFirst({ where, select: { id: true } })
  if (existing) {
    await db.favorite.delete({ where: { id: existing.id } })
    revalidatePath("/account/saved")
    return { ok: true, saved: false }
  }

  await db.favorite.create({
    data:
      kind === "tailor"
        ? { userId: user.id, tailorId: id }
        : { userId: user.id, listingId: id },
  })
  revalidatePath("/account/saved")
  return { ok: true, saved: true }
}
