import { test, expect } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"

import { STATE } from "./auth"

/**
 * Step 16 a11y audit (spec Section 15): axe over the key public AND
 * authenticated surfaces. Lighthouse already scored the public pages 100
 * (documented in scripts/lighthouse); this pass covers the authed areas
 * Lighthouse can't reach without a session.
 *
 * Scope: WCAG 2.1 AA rules. Best-practice-level noise (region, landone,
 * page-has-heading-one on dialogs) is excluded deliberately — the pages
 * sit inside the root layout which carries landmarks.
 */
const quiet = ["region", "landmark-one-main", "page-has-heading-one", "bypass"]

test.describe("a11y — public pages", () => {
  for (const path of [
    "/",
    "/search",
    "/categories/dresses",
    "/tailors/amaka-stitches",
    "/services/bespoke-ankara-midi-dress",
    "/signin",
  ]) {
    test(`axe: ${path}`, async ({ page }) => {
      await page.goto(path)
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .disableRules(quiet)
        .analyze()
      const violations = results.violations
      expect(
        violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`),
        path,
      ).toEqual([])
    })
  }
})

test.describe("a11y — authenticated pages", () => {
  test("customer surfaces (orders, addresses, measurements, cart)", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: STATE.ngozi })
    const page = await ctx.newPage()
    for (const path of ["/account", "/account/orders", "/account/addresses", "/account/measurements", "/cart"]) {
      await page.goto(path)
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .disableRules(quiet)
        .analyze()
      expect(
        results.violations.map((v) => v.id),
        path,
      ).toEqual([])
    }
    await ctx.close()
  })

  test("tailor surfaces (orders console, earnings, listings)", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: STATE.amaka })
    const page = await ctx.newPage()
    for (const path of ["/studio", "/studio/orders", "/studio/earnings", "/studio/listings", "/studio/reviews"]) {
      await page.goto(path)
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .disableRules(quiet)
        .analyze()
      expect(
        results.violations.map((v) => v.id),
        path,
      ).toEqual([])
    }
    // Authed consoles also carry the noindex meta
    await page.goto("/studio/orders")
    expect(await page.getAttribute('meta[name="robots"]', "content")).toContain("noindex")
    await ctx.close()
  })

  test("admin console (dashboard, orders, ledger, fees)", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: STATE.admin })
    const page = await ctx.newPage()
    for (const path of ["/admin", "/admin/orders", "/admin/ledger", "/admin/fees", "/admin/audit"]) {
      await page.goto(path)
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .disableRules(quiet)
        .analyze()
      expect(
        results.violations.map((v) => v.id),
        path,
      ).toEqual([])
    }
    expect(await page.getAttribute('meta[name="robots"]', "content")).toContain("noindex")
    await ctx.close()
  })
  // The checkout wizard's three steps are audited inline by the full-chain
  // spec, which drives them with a real order (see full-chain.spec.ts).
})
