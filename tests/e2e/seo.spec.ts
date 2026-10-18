import { test, expect } from "@playwright/test"

/**
 * Step 16 SEO surface (spec Sections 3.2/3.3/15) — codified from the
 * manual curl verification so regressions fail CI, not a search engine.
 */
test.describe("SEO", () => {
  test("robots.txt locks private surfaces and points at the sitemap", async ({ request }) => {
    const txt = await (await request.get("/robots.txt")).text()
    expect(txt).toContain("User-Agent: *")
    for (const path of ["/admin", "/studio", "/account", "/checkout", "/cart", "/api"]) {
      expect(txt).toContain(`Disallow: ${path}`)
    }
    expect(txt).toMatch(/Sitemap: .*\/sitemap\.xml/)
  })

  test("sitemap.xml lists home, search, categories, tailors and active services", async ({
    request,
  }) => {
    const xml = await (await request.get("/sitemap.xml")).text()
    expect(xml).toContain("<loc>http://localhost:3000</loc>")
    expect(xml).toContain("/search")
    expect(xml).toContain("/categories/dresses")
    expect(xml).toContain("/tailors/amaka-stitches")
    expect(xml).toContain("/services/bespoke-ankara-midi-dress")
    // No private surface may leak in
    for (const bad of ["/admin", "/studio", "/account", "/checkout", "/cart"]) {
      expect(xml).not.toContain(`${bad}<`)
    }
  })

  test("home carries the default OG card, twitter card and WebSite JSON-LD", async ({ page }) => {
    await page.goto("/")
    expect(await page.title()).toContain("E-Tailor")
    const og = await page.getAttribute('meta[property="og:image"]', "content")
    expect(og).toContain("/og-default.png")
    expect(await page.getAttribute('meta[name="twitter:card"]', "content")).toBe(
      "summary_large_image",
    )
    const ld = await page
      .locator('script[type="application/ld+json"]')
      .first()
      .textContent()
    expect(ld).toContain('"@type":"WebSite"')
    expect(ld).toContain("/search?q={search_term_string}")
  })

  test("service page: canonical, OG fallback and Service+BreadcrumbList JSON-LD", async ({
    page,
  }) => {
    await page.goto("/services/bespoke-ankara-midi-dress")
    expect(
      await page.getAttribute('link[rel="canonical"]', "href"),
    ).toContain("/services/bespoke-ankara-midi-dress")
    // seeded media are SVGs → OG falls back to the raster default card
    expect(await page.getAttribute('meta[property="og:image"]', "content")).toContain(
      "/og-default.png",
    )
    const ld = await page
      .locator('script[type="application/ld+json"]')
      .first()
      .textContent()
    expect(ld).toContain('"@type":"Service"')
    expect(ld).toContain('"priceCurrency":"NGN"')
    expect(ld).toContain('"@type":"BreadcrumbList"')
    expect(ld).toContain("Amaka Stitches")
  })

  test("tailor storefront: LocalBusiness + BreadcrumbList JSON-LD", async ({ page }) => {
    await page.goto("/tailors/amaka-stitches")
    const ld = await page
      .locator('script[type="application/ld+json"]')
      .first()
      .textContent()
    expect(ld).toContain('"@type":"LocalBusiness"')
    expect(ld).toContain('"@type":"BreadcrumbList"')
  })

  test("search and category pages canonicalise away their query spaces", async ({ page }) => {
    await page.goto("/search?q=ankara&maxPrice=50000")
    expect(await page.getAttribute('link[rel="canonical"]', "href")).toContain("/search")
    await page.goto("/categories/dresses")
    expect(await page.getAttribute('link[rel="canonical"]', "href")).toContain(
      "/categories/dresses",
    )
  })

  test("private surfaces are noindex (belt-and-braces with robots.txt)", async ({ page }) => {
    // /cart is the one transactional surface that renders signed-out;
    // the authed consoles carry the same meta via their layouts (a11y
    // spec signs in and asserts it there).
    await page.goto("/cart")
    const robots = await page.getAttribute('meta[name="robots"]', "content")
    expect(robots).toContain("noindex")
  })

  test("icons and OG image resolve", async ({ request }) => {
    for (const path of ["/favicon.ico", "/icon.svg", "/apple-icon.png", "/og-default.png"]) {
      const res = await request.get(path)
      expect(res.status(), path).toBe(200)
    }
  })
})
