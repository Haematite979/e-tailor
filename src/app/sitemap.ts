import type { MetadataRoute } from "next"

import { db } from "@/lib/db"

/**
 * sitemap.xml (spec Section 15): every indexable public route — the home,
 * the browse surface, category pages, tailor storefronts and ACTIVE service
 * listings. Moderated/PENDING listings and private areas are excluded.
 * Drafted per request and cache-tagged by Next; seeded catalogues are small
 * so a single document is fine.
 */
export const revalidate = 3600

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const siteUrl = process.env.NEXTAUTH_URL ?? "http://localhost:3000"

  // D-105: a database is not guaranteed at BUILD time (Render's build
  // pipeline runs without the persistent disk attached). Fall back to the
  // always-present routes; ISR (revalidate above) fills the catalogue URLs
  // in on the first request once the database is reachable. With a DB
  // present the document is identical to before.
  let categories: { slug: string }[] = []
  let tailors: { slug: string; updatedAt: Date }[] = []
  let listings: { slug: string; updatedAt: Date }[] = []
  try {
    ;[categories, tailors, listings] = await Promise.all([
      db.category.findMany({ select: { slug: true } }),
      db.tailorProfile.findMany({
        where: { status: "ACTIVE" },
        select: { slug: true, updatedAt: true },
      }),
      db.listing.findMany({
        where: { active: true },
        select: { slug: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
        take: 500,
      }),
    ])
  } catch (err) {
    console.warn(
      "[sitemap] catalogue queries unavailable — emitting static routes only:",
      (err as Error).message,
    )
  }

  return [
    {
      url: siteUrl,
      changeFrequency: "daily",
      priority: 1,
    },
    {
      url: `${siteUrl}/search`,
      changeFrequency: "daily",
      priority: 0.9,
    },
    ...categories.map((c) => ({
      url: `${siteUrl}/categories/${c.slug}`,
      changeFrequency: "daily" as const,
      priority: 0.8,
    })),
    ...tailors.map((t) => ({
      url: `${siteUrl}/tailors/${t.slug}`,
      lastModified: t.updatedAt,
      changeFrequency: "weekly" as const,
      priority: 0.7,
    })),
    ...listings.map((l) => ({
      url: `${siteUrl}/services/${l.slug}`,
      lastModified: l.updatedAt,
      changeFrequency: "weekly" as const,
      priority: 0.6,
    })),
  ]
}
