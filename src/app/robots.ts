import type { MetadataRoute } from "next"

/**
 * robots (spec Section 15 SEO): public catalogue crawlable, private and
 * transactional surfaces excluded. Served by the Next metadata route so the
 * sitemap URL tracks NEXTAUTH_URL instead of a hardcoded host.
 */
export default function robots(): MetadataRoute.Robots {
  const siteUrl = process.env.NEXTAUTH_URL ?? "http://localhost:3000"
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/admin",
          "/studio",
          "/account",
          "/checkout",
          "/cart",
          "/api",
          "/after-signin",
          "/dev",
        ],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
  }
}
