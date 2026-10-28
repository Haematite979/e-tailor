import { expect, test } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"

import { awaitShellReady } from "./helpers/ready"

/**
 * WCAG 2.2 AA scans (Step 16, D-092; spec Section 16: "WCAG 2.2 AA on
 * core flows"). axe-core walks each core-flow surface — the public
 * commerce path, the customer account, the tailor studio, the admin
 * console, and the checkout measurements step — under the WCAG 2.x
 * A/AA rule tags. Any violation fails the run with the offending
 * nodes in the diff.
 */

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]

function describeViolations(violations: Awaited<ReturnType<AxeBuilder["analyze"]>>["violations"]) {
  return violations
    .map((v) => {
      const nodes = v.nodes.map((n) => `      ${n.target.join(" ")}`).join("\n")
      return `  [${v.id}] ${v.help}\n    ${v.helpUrl}\n    affected:\n${nodes}`
    })
    .join("\n")
}

async function scan(page: import("@playwright/test").Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  expect(describeViolations(results.violations), "axe WCAG 2.x AA violations").toBe("")
}

test.describe.configure({ mode: "serial" })

test("public surfaces: home, search, category, storefront, service", async ({ page }) => {
  for (const [name, url] of [
    ["home", "/"],
    ["search", "/search"],
    ["search with query", "/search?q=ankara"],
    ["category", "/categories/bridal"],
    ["storefront", "/tailors/amaka-stitches"],
    ["service", "/services/bespoke-ankara-midi-dress"],
    ["signin", "/signin"],
  ] as const) {
    await page.goto(url)
    await page.waitForLoadState("domcontentloaded")
    await scan(page)
    void name
  }
})

test("customer account surfaces", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/ngozi.json" })
  const page = await ctx.newPage()
  for (const url of ["/account", "/account/orders", "/cart"]) {
    await page.goto(url)
    await awaitShellReady(page)
    await scan(page)
  }
  await ctx.close()
})

test("tailor studio surfaces", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/amaka.json" })
  const page = await ctx.newPage()
  for (const url of ["/studio", "/studio/orders", "/studio/earnings", "/studio/listings"]) {
    await page.goto(url)
    await awaitShellReady(page)
    await scan(page)
  }
  await ctx.close()
})

test("checkout measurements step", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/ngozi.json" })
  const page = await ctx.newPage()
  // Order-now from a DIFFERENT tailor than the journey's (carts are
  // per-tailor), so this scan never disturbs the order→payout path.
  await page.goto("/services/two-piece-suit-fully-canvassed")
  await awaitShellReady(page, { anonymous: true })
  await page.getByRole("button", { name: /Order now/i }).click()
  await expect(page.getByRole("heading", { name: "Measurements", level: 3 })).toBeVisible()
  // The fullest profile ("Me") so Continue reaches the delivery step —
  // the default selection is a partial profile with required gaps.
  const meRadio = page
    .getByRole("radiogroup", { name: "Measurement profile" })
    .getByRole("radio", { name: /^Me / })
  if (await meRadio.count()) await meRadio.click()
  await scan(page)
  // Suits fields the profile doesn't cover — fill whatever the step
  // flags as required (same loop the journey uses).
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.getByRole("button", { name: "Continue" }).click()
    const missing = await page.locator("p").filter({ hasText: " is required." }).allTextContents()
    const fieldsMissing = [...new Set(missing)]
      .map((t) => t.replace(" is required.", "").trim())
      .filter((f) => f.length > 0 && f.length < 40)
    if (fieldsMissing.length === 0) break
    for (const field of fieldsMissing) {
      // Label renders as "Chest (cm)" — the unit is part of the text.
      await page.getByLabel(new RegExp(`^${field} \\((cm|in)\\)$`)).fill("62")
    }
  }
  // The delivery step renders the address form + method radios.
  await expect(
    page.getByRole("heading", { name: /How should the work get to you/i }),
  ).toBeVisible()
  await scan(page)
  await ctx.close()
})

test("admin console", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/admin.json" })
  const page = await ctx.newPage()
  for (const url of ["/admin", "/admin/kyc", "/admin/orders"]) {
    await page.goto(url)
    await awaitShellReady(page)
    await scan(page)
  }
  await ctx.close()
})
