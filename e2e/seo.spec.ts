import { expect, test } from "@playwright/test"

/**
 * SEO structural guards (Step 16, D-088/089). These pin the plumbing
 * the crawler-facing pages promise: robots, sitemap shape, canonicals,
 * JSON-LD graph, social cards, icons, and noindex on private trees.
 */

const STOREFRONT = "/tailors/amaka-stitches"
const SERVICE = "/services/bespoke-ankara-midi-dress"
const CATEGORY = "/categories/bridal"

type LdNode = Record<string, unknown>

async function jsonLdNodes(html: string): Promise<LdNode[]> {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(
    (m) => JSON.parse(m[1]) as LdNode,
  )
}

/**
 * Flatten every JSON-LD block into its node list — top-level objects
 * and @graph members alike — so nested-structured pages (aggregate
 * ratings live INSIDE their LocalBusiness/Service node, which is the
 * schema.org-correct shape) and graph-structured pages assert the
 * same way.
 */
function graphNodes(lds: LdNode[]): LdNode[] {
  return lds.flatMap((ld) => ((ld["@graph"] as LdNode[]) ?? [ld]))
}

/**
 * The catalogue pages are ISR (revalidate 300). A run without a fresh
 * e2e-prepare can inherit a cached render from the previous server
 * process; one reload forces the revalidated page, which is what a
 * fresh crawl sees.
 */
async function gotoSettled(page: import("@playwright/test").Page, url: string) {
  const res = await page.goto(url)
  expect(res?.status()).toBe(200)
  await page.reload()
  return page.content()
}

test("storefront: canonical + LocalBusiness/AggregateRating/BreadcrumbList", async ({ page }) => {
  const html = await gotoSettled(page, STOREFRONT)
  expect(html).toMatch(
    new RegExp(`<link rel="canonical" href="http://localhost:3100${STOREFRONT}"\\s*/?>`),
  )
  const nodes = graphNodes(await jsonLdNodes(html))
  const types = nodes.map((n) => String(n["@type"]))
  expect(types).toContain("LocalBusiness")
  expect(types).toContain("BreadcrumbList")
  // AggregateRating is a property of the LocalBusiness node (the
  // schema.org-correct nesting), not a sibling graph node.
  const business = nodes.find((n) => n["@type"] === "LocalBusiness")
  const rating = business?.aggregateRating as LdNode | undefined
  expect(rating?.["@type"]).toBe("AggregateRating")
  expect(Number(rating?.ratingValue)).toBeGreaterThan(0)
  expect(Number(rating?.reviewCount)).toBeGreaterThan(0)
})

test("service page: canonical + Service with offers + BreadcrumbList", async ({ page }) => {
  const html = await gotoSettled(page, SERVICE)
  expect(html).toMatch(
    new RegExp(`<link rel="canonical" href="http://localhost:3100${SERVICE}"\\s*/?>`),
  )
  const nodes = graphNodes(await jsonLdNodes(html))
  const types = nodes.map((n) => String(n["@type"]))
  expect(types).toContain("Service")
  expect(types).toContain("BreadcrumbList")
  // Service.offers — the spec's "Product/Service with offers" shape.
  const service = nodes.find((n) => n["@type"] === "Service")
  const offers = service?.offers as LdNode | LdNode[] | undefined
  const offerList = Array.isArray(offers) ? offers : offers ? [offers] : []
  expect(offerList.length).toBeGreaterThan(0)
  expect(offerList.some((o) => Number(o.price) > 0)).toBe(true)
})

test("category page: canonical + BreadcrumbList", async ({ page }) => {
  const html = await gotoSettled(page, CATEGORY)
  expect(html).toMatch(
    new RegExp(`<link rel="canonical" href="http://localhost:3100${CATEGORY}"\\s*/?>`),
  )
  const nodes = graphNodes(await jsonLdNodes(html))
  expect(nodes.map((n) => String(n["@type"]))).toContain("BreadcrumbList")
})

test("robots.txt disallows private trees and points at the sitemap", async ({ request }) => {
  const res = await request.get("/robots.txt")
  expect(res.status()).toBe(200)
  const body = await res.text()
  for (const path of [
    "/admin",
    "/studio",
    "/account",
    "/messages",
    "/cart",
    "/checkout",
    "/api",
    "/dev",
  ]) {
    expect(body, `robots should disallow ${path}`).toContain(`Disallow: ${path}`)
  }
  expect(body).toContain("Sitemap: http://localhost:3100/sitemap.xml")
})

test("sitemap lists catalogue surfaces only", async ({ request }) => {
  const res = await request.get("/sitemap.xml")
  expect(res.status()).toBe(200)
  const xml = await res.text()
  expect(xml).toContain("/tailors/amaka-stitches")
  expect(xml).toContain("/services/bespoke-ankara-midi-dress")
  expect(xml).toContain("/categories/bridal")
  // Non-ACTIVE studios and private trees never appear.
  expect(xml).not.toContain("/tailors/tunde") // DRAFT / PENDING personas
  expect(xml).not.toContain("/admin")
  expect(xml).not.toContain("/search")
  expect(xml).not.toContain("/signin")
})

test("home carries the social card and icons", async ({ request }) => {
  const res = await request.get("/")
  const html = await res.text()
  expect(html).toContain('property="og:image"')
  expect(html).toContain("/og-default.png")
  expect(html).toContain('name="twitter:card"')

  for (const asset of ["/og-default.png", "/icon.svg", "/apple-icon.png"]) {
    const assetRes = await request.get(asset)
    expect(assetRes.status(), `${asset} should serve`).toBe(200)
  }
})

test("private trees are noindex for crawlers", async ({ request }) => {
  for (const path of ["/search?q=lace", "/signin", "/cart"]) {
    const res = await request.get(path)
    const html = await res.text()
    expect(html, `${path} should be noindex`).toContain('<meta name="robots" content="noindex"')
  }
  // /admin does not leak markup to anonymous crawlers at all.
  const admin = await request.get("/admin", { maxRedirects: 0 })
  expect(admin.status()).toBeGreaterThanOrEqual(300)
  expect(admin.status()).toBeLessThan(400)
})
