import { expect, test, type Locator, type Page } from "@playwright/test"

import { awaitShellReady } from "./helpers/ready"

/**
 * Keyboard-only walkthroughs (Step 16, D-092; spec Section 16:
 * "Keyboard-only walkthrough of search, checkout, and the tailor
 * order flow works").
 *
 * No page.click() in the walked flows — every action is Tab / Arrow /
 * Enter / Space through the real tab order, and each hop asserts
 * document.activeElement so reachability is proven, not assumed.
 */

test.describe.configure({ mode: "serial" })

/** Is the page's live focus exactly on `target`? (node identity, not equality of handles) */
async function activeIs(page: Page, target: Locator): Promise<boolean> {
  const active = await page.evaluateHandle(() => document.activeElement)
  try {
    return await target.evaluate((node, activeEl) => node === activeEl, active)
  } catch {
    return false
  }
}

/** Press Tab until focus lands on `target`; throws if the tab order never reaches it. */
async function tabTo(page: Page, target: Locator, maxTabs = 80) {
  for (let i = 0; i < maxTabs; i++) {
    if (await activeIs(page, target)) return
    await page.keyboard.press("Tab")
  }
  throw new Error(`tabTo: focus never reached the target after ${maxTabs} tabs`)
}

test("search: query, filters, and results by keyboard", async ({ page }) => {
  await page.goto("/search")
  await page.waitForLoadState("domcontentloaded")

  // The skip link is the first tab stop.
  await page.keyboard.press("Tab")
  expect(
    await activeIs(page, page.getByRole("link", { name: "Skip to content" })),
    "first Tab should focus the skip link",
  ).toBe(true)
  await page.keyboard.press("Enter")
  await expect(page.locator("#main")).toBeVisible()

  // The search field is reachable from the tab order — type into it
  // and submit with Enter.
  const searchInput = page.getByLabel("Search", { exact: true })
  await tabTo(page, searchInput)
  expect(await activeIs(page, searchInput)).toBe(true)
  await page.keyboard.type("ankara")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/q=ankara/)

  // Desktop sidebar filters: the rating chip is reachable and
  // operable with Enter (URL is the filter source of truth).
  const ratingChip = page
    .getByRole("group", { name: "Minimum rating" })
    .getByRole("button", { name: "4.5+" })
  await tabTo(page, ratingChip)
  expect(await activeIs(page, ratingChip)).toBe(true)
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/rating=4\.5/, { timeout: 15_000 })

  // A storefront link from the results is reachable and follows via Enter.
  const firstResult = page.getByRole("link", { name: /Amaka/i }).first()
  await tabTo(page, firstResult)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { level: 1, name: /Amaka Stitches/i })).toBeVisible()
})

test("checkout: order placed by keyboard only", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/ngozi.json" })
  const page = await ctx.newPage()

  await page.goto("/services/bespoke-ankara-midi-dress")
  await awaitShellReady(page, { anonymous: true })

  // Order now — reached through the tab order, activated with Enter.
  const orderNow = page.getByRole("button", { name: /Order now/i })
  await tabTo(page, orderNow)
  expect(await activeIs(page, orderNow)).toBe(true)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: "Measurements", level: 3 })).toBeVisible()

  // Measurement profile: native arrow keys on the custom radio group
  // (D-094 roving) — arrow onto the fullest profile and stay on it.
  const profileGroup = page.getByRole("radiogroup", { name: "Measurement profile" })
  const radios = profileGroup.getByRole("radio")
  const meRadio = profileGroup.getByRole("radio", { name: /^Me / })
  if ((await radios.count()) > 1 && (await meRadio.count()) > 0) {
    await tabTo(page, radios.first())
    for (let i = 0; i < (await radios.count()); i++) {
      if (await meRadio.isChecked()) break
      await page.keyboard.press("ArrowDown")
    }
    expect(await meRadio.isChecked(), "arrow keys should select the Me profile").toBe(true)
  }

  // Continue to the delivery step via the button in the tab order.
  const continueBtn = page.getByRole("button", { name: "Continue" })
  await tabTo(page, continueBtn)
  expect(await activeIs(page, continueBtn)).toBe(true)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: /How should the work get to you/i })).toBeVisible()

  // Fulfilment radios by arrow keys.
  const methods = page.getByRole("radiogroup", { name: "Fulfilment method" }).getByRole("radio")
  await tabTo(page, methods.first())
  await page.keyboard.press("ArrowDown")
  if ((await methods.count()) > 1) {
    await expect(methods.nth(1)).toBeChecked()
    await page.keyboard.press("ArrowUp")
  }
  await expect(methods.first()).toBeChecked()

  const continueDelivery = page.getByRole("button", { name: "Continue" })
  await tabTo(page, continueDelivery)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: "Review your order" })).toBeVisible()

  // Place the order with Enter alone.
  const place = page.getByRole("button", { name: "Place order" })
  await tabTo(page, place)
  expect(await activeIs(page, place)).toBe(true)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: /Waiting for Amaka/i })).toBeVisible({
    timeout: 30_000,
  })
  await ctx.close()
})

test("tailor order flow: accept by keyboard", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/amaka.json" })
  const page = await ctx.newPage()

  await page.goto("/studio/orders")
  await awaitShellReady(page)

  // Open the newest request from the inbox via its link.
  const newest = page.getByRole("link", { name: /ET-[0-9A-Z]{6}/ }).first()
  await tabTo(page, newest)
  expect(await activeIs(page, newest)).toBe(true)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: "Respond to this request" })).toBeVisible()

  // Accept with the suggested defaults.
  const accept = page.getByRole("button", { name: /^Accept/i }).first()
  await tabTo(page, accept)
  expect(await activeIs(page, accept)).toBe(true)
  await page.keyboard.press("Enter")
  await expect(page.getByText(/Waiting for escrow payment|Job progress/i).first()).toBeVisible({
    timeout: 30_000,
  })
  await ctx.close()
})
