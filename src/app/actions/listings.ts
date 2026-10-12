"use server"

/**
 * Listing CRUD actions (Step 6, spec 3.2).
 *
 * Security posture (Section 13 — same rules as the onboarding actions):
 * - every action re-authenticates via the session and re-checks the TAILOR
 *   role against the DB; the target listing is always fetched with
 *   `tailor: { userId }` in the WHERE clause, so row-level ownership is
 *   structural — a tailor can never touch another tailor's listing
 * - every input is zod-validated server-side; money arrives as integer
 *   minor units and is bounds-checked (never floats)
 * - destructive actions are audit-logged; public pages are revalidated
 *   on demand (spec Section 10 ISR)
 *
 * Lifecycle (D-028): step 1 creates the row INACTIVE (a draft). Only the
 * final step — or the manager toggle — can set active, and publishing
 * requires at least one photo and one fulfilment method. The public pages
 * additionally require the studio to be ACTIVE, so a draft studio's
 * listings stay invisible even when marked active.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser, type SessionUser } from "@/lib/rbac"
import { deleteStored } from "@/lib/storage"
import { listingSlugTaken, slugify, uniqueSlug } from "@/lib/slug"

export type ListingActionResult =
  | { ok: true; id: string; slug: string }
  | { ok: false; error: string; field?: string }

// Money bounds: ₦500 … ₦5,000,000 in kobo (integer minor units).
const MIN_PRICE_MINOR = 50_000
const MAX_PRICE_MINOR = 500_000_000

const LISTING_PHOTO_RE = /^\/api\/files\/listing\/([a-f0-9]{32}\.(jpg|png|webp))$/

async function requireTailor(): Promise<
  { ok: true; user: SessionUser } | { ok: false; error: string }
> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }
  if (!user.roles.includes("TAILOR")) {
    return { ok: false, error: "Only tailors can manage listings." }
  }
  return { ok: true, user }
}

/** Fetch a listing that belongs to the calling tailor (structural ownership). */
async function ownedListing(userId: string, id: string) {
  return db.listing.findFirst({
    where: { id, tailor: { userId } },
    select: {
      id: true,
      slug: true,
      title: true,
      media: true,
      fulfilment: true,
      active: true,
      tailor: { select: { slug: true, status: true, categoryIds: true } },
    },
  })
}

function asMediaArray(value: unknown): string[] {
  return Array.isArray(value) ? (value as string[]) : []
}

/** Public-cache invalidation for everything a listing edit can touch. */
function revalidateListing(listing: {
  slug: string
  tailor: { slug: string }
}): void {
  revalidatePath("/studio/listings")
  revalidatePath("/studio/listings/[id]/edit", "page")
  revalidatePath(`/tailors/${listing.tailor.slug}`)
  revalidatePath("/tailors/[slug]", "page")
  revalidatePath(`/services/${listing.slug}`)
  revalidatePath("/services/[slug]", "page")
  revalidatePath("/")
}

class PhotoLimitError extends Error {
  constructor() {
    super("PHOTO_LIMIT")
  }
}

// ---------------------------------------------------------------------------
// Step 1 — basics (creates the draft row on first save)
// ---------------------------------------------------------------------------

const basicsSchema = z.object({
  id: z.string().min(1).nullable(),
  title: z.string().trim().min(3, "Give the service a clear title (at least 3 characters).").max(80),
  categoryId: z.string().min(1, "Pick a category."),
  description: z
    .string()
    .trim()
    .min(40, "Describe the service — at least 40 characters helps customers decide.")
    .max(2000),
  basePriceMinor: z
    .number()
    .int()
    .min(MIN_PRICE_MINOR, "The base price must be at least ₦500.")
    .max(MAX_PRICE_MINOR, "For jobs above ₦5,000,000, agree terms in person first."),
  turnaroundDays: z
    .number()
    .int()
    .min(1, "Turnaround is at least 1 day.")
    .max(365, "Turnaround is at most 365 days."),
  revisionsIncluded: z.number().int().min(0).max(10),
})

export async function saveListingBasicsAction(input: unknown): Promise<ListingActionResult> {
  const guard = await requireTailor()
  if (!guard.ok) return { ok: false, error: guard.error }
  const { user } = guard

  const parsed = basicsSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: issue.message, field: String(issue.path[0] ?? "") }
  }
  const data = parsed.data

  const category = await db.category.findUnique({
    where: { id: data.categoryId },
    select: { id: true, name: true },
  })
  if (!category) {
    return { ok: false, error: "That category no longer exists.", field: "categoryId" }
  }

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true, categoryIds: true },
  })
  if (!tailor) {
    return { ok: false, error: "Create your studio first — finish the onboarding wizard." }
  }

  // Listing categories stay within the tailor's declared categories so the
  // storefront stays coherent (D-029). Tailors without categories (edge
  // case: role granted outside the wizard) may pick any category.
  const tailorCategories = Array.isArray(tailor.categoryIds)
    ? (tailor.categoryIds as string[])
    : []
  if (tailorCategories.length > 0 && !tailorCategories.includes(category.id)) {
    return {
      ok: false,
      error: `Pick one of your studio's categories (${category.name} isn't one of them).`,
      field: "categoryId",
    }
  }

  if (data.id) {
    const existing = await ownedListing(user.id, data.id)
    if (!existing) return { ok: false, error: "Listing not found." }
    await db.listing.update({
      where: { id: existing.id },
      data: {
        title: data.title,
        categoryId: data.categoryId,
        description: data.description,
        basePriceMinor: data.basePriceMinor,
        turnaroundDays: data.turnaroundDays,
        revisionsIncluded: data.revisionsIncluded,
      },
    })
    await logAudit(user.id, "listing.edit.basics", `listing:${existing.id}`, {
      title: data.title,
    })
    revalidateListing(existing)
    return { ok: true, id: existing.id, slug: existing.slug }
  }

  const slug = await uniqueSlug(slugify(data.title), listingSlugTaken)
  const created = await db.listing.create({
    data: {
      tailorId: tailor.id,
      categoryId: data.categoryId,
      slug,
      title: data.title,
      description: data.description,
      media: [],
      basePriceMinor: data.basePriceMinor,
      turnaroundDays: data.turnaroundDays,
      revisionsIncluded: data.revisionsIncluded,
      fulfilment: ["DROPOFF", "PICKUP"],
      active: false, // draft until the final wizard step publishes it (D-028)
    },
    select: { id: true, slug: true, tailor: { select: { slug: true } } },
  })
  await logAudit(user.id, "listing.create", `listing:${created.id}`, { title: data.title })
  return { ok: true, id: created.id, slug: created.slug }
}

// ---------------------------------------------------------------------------
// Step 2 — photos (append / remove / reorder; cover = first)
// ---------------------------------------------------------------------------

async function mutateMedia(
  userId: string,
  id: string,
  mutate: (media: string[]) => Promise<string[] | null>,
  auditAction: string,
): Promise<ListingActionResult> {
  const listing = await ownedListing(userId, id)
  if (!listing) return { ok: false, error: "Listing not found." }

  const next = await mutate(asMediaArray(listing.media))
  if (next === null) {
    return { ok: true, id: listing.id, slug: listing.slug }
  }
  await db.listing.update({ where: { id: listing.id }, data: { media: next } })
  await logAudit(userId, auditAction, `listing:${listing.id}`, { count: next.length })
  revalidateListing(listing)
  return { ok: true, id: listing.id, slug: listing.slug }
}

export async function addListingPhotoAction(id: string, url: string): Promise<ListingActionResult> {
  const guard = await requireTailor()
  if (!guard.ok) return { ok: false, error: guard.error }

  if (!LISTING_PHOTO_RE.test(url)) {
    return { ok: false, error: "Upload the photo first — direct URLs aren't accepted." }
  }
  try {
    return await mutateMedia(
      guard.user.id,
      id,
      async (media) => {
        if (media.includes(url)) return null
        if (media.length >= 8) throw new PhotoLimitError()
        return [...media, url]
      },
      "listing.photo.add",
    )
  } catch (err) {
    if (err instanceof PhotoLimitError) {
      return { ok: false, error: "Up to 8 photos per service." }
    }
    throw err
  }
}

export async function removeListingPhotoAction(
  id: string,
  url: string,
): Promise<ListingActionResult> {
  const guard = await requireTailor()
  if (!guard.ok) return { ok: false, error: guard.error }

  const result = await mutateMedia(guard.user.id, id, async (media) => {
    if (!media.includes(url)) return null
    return media.filter((m) => m !== url)
  }, "listing.photo.remove")

  // Best-effort cleanup of the stored file (no-ops for seeded /img paths).
  const match = LISTING_PHOTO_RE.exec(url)
  if (match && result.ok) await deleteStored("listing", match[1])
  return result
}

export async function moveListingPhotoAction(
  id: string,
  url: string,
  direction: "earlier" | "later",
): Promise<ListingActionResult> {
  const guard = await requireTailor()
  if (!guard.ok) return { ok: false, error: guard.error }

  return mutateMedia(guard.user.id, id, async (media) => {
    const index = media.indexOf(url)
    if (index === -1) return null
    const target = direction === "earlier" ? index - 1 : index + 1
    if (target < 0 || target >= media.length) return null
    const next = [...media]
    ;[next[index], next[target]] = [next[target], next[index]]
    return next
  }, `listing.photo.move.${direction}`)
}

// ---------------------------------------------------------------------------
// Step 3 — packages & add-ons (replace-all)
// ---------------------------------------------------------------------------

const offerSchema = z.object({
  id: z.string().min(1).nullable(),
  packages: z
    .array(
      z.object({
        name: z.string().trim().min(2, "Package names need at least 2 characters.").max(40),
        priceMinor: z.number().int().min(MIN_PRICE_MINOR).max(MAX_PRICE_MINOR),
        turnaroundDays: z.number().int().min(1).max(365),
        details: z.string().trim().max(300, "Keep package details under 300 characters.").default(""),
      }),
    )
    .max(4, "Up to 4 packages per service."),
  addons: z
    .array(
      z.object({
        name: z.string().trim().min(2, "Add-on names need at least 2 characters.").max(60),
        priceMinor: z.number().int().min(100).max(MAX_PRICE_MINOR),
      }),
    )
    .max(8, "Up to 8 add-ons per service."),
})

export async function saveListingOffersAction(input: unknown): Promise<ListingActionResult> {
  const guard = await requireTailor()
  if (!guard.ok) return { ok: false, error: guard.error }
  const { user } = guard

  const parsed = offerSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: issue.message, field: String(issue.path[0] ?? "") }
  }
  const { id, packages, addons } = parsed.data

  const listing = await ownedListing(user.id, id ?? "")
  if (!listing) return { ok: false, error: "Listing not found." }

  const names = packages.map((p) => p.name.toLowerCase())
  if (new Set(names).size !== names.length) {
    return { ok: false, error: "Package names must be unique.", field: "packages" }
  }

  await db.$transaction([
    db.listingPackage.deleteMany({ where: { listingId: listing.id } }),
    db.listingAddon.deleteMany({ where: { listingId: listing.id } }),
    ...(packages.length
      ? [
          db.listingPackage.createMany({
            data: packages.map((p) => ({
              listingId: listing.id,
              name: p.name,
              priceMinor: p.priceMinor,
              turnaroundDays: p.turnaroundDays,
              details: p.details,
            })),
          }),
        ]
      : []),
    ...(addons.length
      ? [
          db.listingAddon.createMany({
            data: addons.map((a) => ({
              listingId: listing.id,
              name: a.name,
              priceMinor: a.priceMinor,
            })),
          }),
        ]
      : []),
  ])

  await logAudit(user.id, "listing.edit.offers", `listing:${listing.id}`, {
    packages: packages.length,
    addons: addons.length,
  })
  revalidateListing(listing)
  return { ok: true, id: listing.id, slug: listing.slug }
}

// ---------------------------------------------------------------------------
// Step 4 — fulfilment + publish, and the manager quick-toggle
// ---------------------------------------------------------------------------

const AVAILABLE_METHODS = ["DROPOFF", "PICKUP", "TAILOR_DELIVERY"] as const

const fulfilmentSchema = z.object({
  id: z.string().min(1),
  fulfilment: z
    .array(z.enum(["DROPOFF", "PICKUP", "TAILOR_DELIVERY"]))
    .min(1, "Offer at least one way to get the work done."),
  publish: z.boolean(),
})

/** Publishing requires photos + fulfilment; drafts may save anything. */
async function setListingActive(
  userId: string,
  listingId: string,
  active: boolean,
): Promise<ListingActionResult> {
  const listing = await ownedListing(userId, listingId)
  if (!listing) return { ok: false, error: "Listing not found." }

  if (active) {
    const media = asMediaArray(listing.media)
    if (media.length === 0) {
      return { ok: false, error: "Add at least one photo before going live.", field: "media" }
    }
    const fulfilment = Array.isArray(listing.fulfilment) ? (listing.fulfilment as string[]) : []
    if (fulfilment.length === 0) {
      return {
        ok: false,
        error: "Pick at least one fulfilment option before going live.",
        field: "fulfilment",
      }
    }
  }

  await db.listing.update({ where: { id: listing.id }, data: { active } })
  await logAudit(userId, active ? "listing.publish" : "listing.pause", `listing:${listing.id}`, {})
  revalidateListing(listing)
  return { ok: true, id: listing.id, slug: listing.slug }
}

export async function saveListingFulfilmentAction(input: unknown): Promise<ListingActionResult> {
  const guard = await requireTailor()
  if (!guard.ok) return { ok: false, error: guard.error }
  const { user } = guard

  const parsed = fulfilmentSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: issue.message, field: String(issue.path[0] ?? "") }
  }
  const { id, fulfilment, publish } = parsed.data

  const listing = await ownedListing(user.id, id)
  if (!listing) return { ok: false, error: "Listing not found." }

  await db.listing.update({
    where: { id: listing.id },
    data: { fulfilment },
  })
  await logAudit(user.id, "listing.edit.fulfilment", `listing:${listing.id}`, { fulfilment })

  return setListingActive(user.id, listing.id, publish)
}

export async function toggleListingActiveAction(
  id: string,
  active: boolean,
): Promise<ListingActionResult> {
  const guard = await requireTailor()
  if (!guard.ok) return { ok: false, error: guard.error }
  return setListingActive(guard.user.id, id, active)
}

// ---------------------------------------------------------------------------
// Delete (hold-to-confirm in the UI; orders attached → pause instead)
// ---------------------------------------------------------------------------

export async function deleteListingAction(id: string): Promise<ListingActionResult> {
  const guard = await requireTailor()
  if (!guard.ok) return { ok: false, error: guard.error }
  const { user } = guard

  const listing = await ownedListing(user.id, id)
  if (!listing) return { ok: false, error: "Listing not found." }

  const orders = await db.orderItem.count({ where: { listingId: listing.id } })
  if (orders > 0) {
    return {
      ok: false,
      error: "This service has orders attached — pause it instead of deleting it.",
    }
  }

  // Clean up stored photos (seeded /img paths no-op).
  for (const url of asMediaArray(listing.media)) {
    const match = LISTING_PHOTO_RE.exec(url)
    if (match) await deleteStored("listing", match[1])
  }

  try {
    await db.listing.delete({ where: { id: listing.id } })
  } catch {
    // P2003: an order item appeared between the count and the delete.
    return {
      ok: false,
      error: "This service has orders attached — pause it instead of deleting it.",
    }
  }

  await logAudit(user.id, "listing.delete", `listing:${listing.id}`, { title: listing.title })
  revalidatePath("/studio/listings")
  revalidatePath(`/tailors/${listing.tailor.slug}`)
  revalidatePath("/tailors/[slug]", "page")
  revalidatePath("/services/[slug]", "page")
  revalidatePath("/")
  return { ok: true, id: listing.id, slug: listing.slug }
}
