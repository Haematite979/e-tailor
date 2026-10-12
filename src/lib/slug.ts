/**
 * URL slug helpers (shared by tailor profiles and service listings).
 *
 * Slugs are generated once at creation and never re-rolled, so external
 * links stay stable when a title is edited later.
 */
import { db } from "@/lib/db"

export function slugify(name: string, maxLength = 48): string {
  const base = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "")
  return base || "item"
}

/**
 * Append `-2`, `-3`, … until `exists(candidate)` returns false. Falls back
 * to a time-based suffix after 50 attempts (effectively unreachable).
 */
export async function uniqueSlug(
  base: string,
  exists: (candidate: string) => Promise<boolean>,
): Promise<string> {
  let candidate = base
  for (let i = 2; i < 50; i++) {
    if (!(await exists(candidate))) return candidate
    candidate = `${base}-${i}`
  }
  return `${base}-${Date.now().toString(36)}`
}

/** Listing-slug uniqueness probe (Listing.slug is globally unique, D-026). */
export function listingSlugTaken(slug: string): Promise<boolean> {
  return db.listing
    .findUnique({ where: { slug }, select: { id: true } })
    .then((row) => row !== null)
}
