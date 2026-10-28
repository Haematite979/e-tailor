import { expect, test } from "@playwright/test"

import { awaitShellReady } from "./helpers/ready"

/**
 * THE full order→payout journey (Step 16, D-093; spec Section 14.16
 * "Playwright tests for the full order-to-payout path").
 *
 * Ngozi orders from Amaka, pays into escrow through the dev simulator
 * (a signed Paystack-shaped webhook against the real endpoint), Amaka
 * takes the job through milestones and hand-over, Ngozi confirms and
 * reviews, Amaka withdraws and the transfer settles through the dev
 * payout simulator. Every hop is the real UI — no shortcuts.
 *
 * Hop accounting (acceptance: "homepage to a paid order in ≤5 steps"):
 * a step is a screen the customer acts on — storefront, service,
 * checkout, payment — counted as page navigations after home.
 */
test.describe.configure({ mode: "serial" })

test("customer: home → paid order", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/ngozi.json" })
  const page = await ctx.newPage()
  const hops: string[] = []
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame()) hops.push(new URL(f.url()).pathname)
  })

  await page.goto("/")
  await expect(page.getByRole("heading", { name: "How it works" })).toBeVisible()

  // 1 — storefront from the home page's tailor rail
  await page.getByRole("link", { name: /Amaka/i }).first().click()
  await expect(page.getByRole("heading", { level: 1, name: /Amaka Stitches/i })).toBeVisible()

  // 2 — service
  await page.getByRole("link", { name: /Ankara/i }).first().click()
  await expect(page.getByRole("heading", { level: 1, name: /ankara/i })).toBeVisible()

  // 3 — order now → checkout for this tailor
  await page.getByRole("button", { name: /Order now/i }).click()
  await expect(page.getByRole("heading", { name: "Measurements", level: 3 })).toBeVisible()

  // Measurements step — Ngozi has saved profiles; "Me" carries the
  // fullest set. Any field the profile doesn't cover gets filled by
  // name from the inline "X is required." errors.
  const profileRadio = page
    .getByRole("radiogroup", { name: "Measurement profile" })
    .getByRole("radio", { name: /^Me / })
  if (await profileRadio.count()) {
    await profileRadio.click()
  } else {
    // Fresh measurements: fill every field in the step.
    const fields = page.locator('section[aria-labelledby="checkout-step-heading"] input')
    const count = await fields.count()
    for (let i = 0; i < count; i++) {
      await fields.nth(i).fill(String(60 + i * 2))
    }
  }
  const labelInput = page.getByLabel("Who is this order for?")
  if (await labelInput.inputValue() === "") await labelInput.fill("Me")
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.getByRole("button", { name: "Continue" }).click()
    const missing = await page
      .locator("p")
      .filter({ hasText: " is required." })
      .allTextContents()
    const fieldsMissing = [...new Set(missing)]
      .map((t) => t.replace(" is required.", "").trim())
      .filter((f) => f.length > 0 && f.length < 40)
    if (fieldsMissing.length === 0) break
    for (const field of fieldsMissing) {
      // Label renders as "Bust (cm)" — the unit is part of the text.
      await page.getByLabel(new RegExp(`^${field} \\((cm|in)\\)$`)).fill("62")
    }
  }

  // Delivery step — first offered method (drop-off).
  await expect(page.getByRole("heading", { name: /How should the work get to you/i })).toBeVisible()
  await page
    .getByRole("radiogroup", { name: "Fulfilment method" })
    .getByRole("radio")
    .first()
    .click()
  await page.getByRole("button", { name: "Continue" }).click()

  // Review step — place the order.
  await expect(page.getByRole("heading", { name: "Review your order" })).toBeVisible()
  await page.getByRole("button", { name: "Place order" }).click()
  // Placement confirmation: the request waits for the tailor; payment
  // unlocks after acceptance (D-043).
  await expect(page.getByRole("heading", { name: /Waiting for Amaka/i })).toBeVisible({
    timeout: 30_000,
  })

  // Acceptance: homepage → placed order in ≤5 user-facing screens
  // after home (storefront, service, checkout, order) — payment adds
  // exactly one more screen later (the provider step).
  const unique = [...new Set(hops.map((p) => p.split("?")[0]))]
    .filter((p) => p !== "/" && !p.startsWith("/_next"))
  expect(unique.length).toBeLessThanOrEqual(5)

  await ctx.close()
})

test("tailor: accept → start → milestone → hand over", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/amaka.json" })
  const page = await ctx.newPage()

  await page.goto("/studio/orders")
  // The newest request sits first in the request inbox.
  await page.getByRole("link", { name: /ET-[0-9A-Z]{6}/ }).first().click()
  await expect(page.getByRole("heading", { name: "Respond to this request" })).toBeVisible()

  // Accept with the suggested defaults.
  await page.getByRole("button", { name: /^Accept/i }).first().click()
  await expect(page.getByText(/Waiting for escrow payment|Job progress/i).first()).toBeVisible({
    timeout: 30_000,
  })
  await ctx.close()
})

test("customer: pay after acceptance, then track", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/ngozi.json" })
  const page = await ctx.newPage()

  await page.goto("/account/orders")
  const newest = page.getByRole("link", { name: /ET-[0-9A-Z]{6}/ }).first()
  await newest.click()
  await page.getByRole("button", { name: "Pay into escrow" }).first().click()
  await expect(page.getByRole("heading", { name: "Development simulator" })).toBeVisible()
  await page.getByRole("button", { name: "Simulate a successful payment" }).click()
  await expect(page.getByText(/is held in escrow/i).first()).toBeVisible({ timeout: 30_000 })
  await ctx.close()
})

test("tailor: progress to delivered", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/amaka.json" })
  const page = await ctx.newPage()

  // The paid order lives in the in-progress filter, not the inbox.
  await page.goto("/studio/orders?f=active")
  await page.getByRole("link", { name: /ET-[0-9A-Z]{6}/ }).first().click()

  await page.getByRole("button", { name: "Start work" }).click()
  await expect(page.getByText(/Work started/i).first()).toBeVisible({ timeout: 30_000 })

  // A milestone carries a progress photo (the form requires one).
  await page.getByLabel("Milestone title").fill("Fabric cut and pinned")
  await page.getByLabel("Note (optional)").fill("Ankara washed and pressed before cutting.")
  await page.setInputFiles('input[type="file"]', "scripts/test-listing-photo.png")
  await expect(page.getByText(/Add photos \(1\/6\)/)).toBeVisible({ timeout: 15_000 })
  await page.getByRole("button", { name: /Post milestone/i }).click()
  await expect(page.getByText("Fabric cut and pinned", { exact: true })).toBeVisible({ timeout: 30_000 })

  await page.getByRole("button", { name: "Work finished" }).click()
  await expect(page.getByText(/ready for hand-over|Ready/i).first()).toBeVisible({
    timeout: 30_000,
  })

  // Hand-over: drop-off — no confirmation code needed.
  await page.getByRole("button", { name: /Mark delivered/i }).first().click()
  await expect(page.getByText(/waiting on the customer/i).first()).toBeVisible({ timeout: 30_000 })
  await ctx.close()
})

test("customer: confirm delivery and review", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/ngozi.json" })
  const page = await ctx.newPage()

  await page.goto("/account/orders")
  await page.getByRole("link", { name: /ET-[0-9A-Z]{6}/ }).first().click()

  await page.getByRole("button", { name: /Received, looks good/i }).click()
  await expect(page.getByText(/tailor has been paid from escrow/i).first()).toBeVisible({
    timeout: 30_000,
  })

  // Review the completed order — overall + all four sub-scores at
  // 5 stars (each is required), then the body text.
  const overall = page.getByRole("radiogroup", { name: "Overall rating" })
  await overall.locator("label").nth(4).click()
  for (const sub of ["Fit", "Quality", "Communication", "Timeliness"]) {
    await page.getByRole("radiogroup", { name: sub }).locator("label").nth(4).click()
  }
  await page.getByLabel("Your review").fill(
    "Beautiful stitching and the fit is exactly right. Delivered on time.",
  )
  await page.getByRole("button", { name: "Post review" }).click()
  await expect(page.getByText(/Review posted|thank you/i).first()).toBeVisible({
    timeout: 30_000,
  })
  await ctx.close()
})

test("tailor: withdraw and settle the payout", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/amaka.json" })
  const page = await ctx.newPage()

  await page.goto("/studio/earnings")
  await awaitShellReady(page)
  await expect(page.getByText("Available now")).toBeVisible()

  await page.getByLabel("Amount (₦)").fill("5000")
  await page.getByLabel("Note (optional)").fill("E2E journey payout")
  // First payout to a bank account demands a 2s hold (spec Section 8
  // hold-to-confirm); later payouts get the plain button. Handle both.
  const holdBtn = page.getByRole("button", { name: "Hold to request payout" })
  if (await holdBtn.count()) {
    await holdBtn.click({ delay: 2600 })
  } else {
    await page.getByRole("button", { name: "Request payout", exact: true }).click()
  }
  await expect(page.getByText(/E2E journey payout/i).first()).toBeVisible({ timeout: 30_000 })

  // Settle the transfer through the dev payout simulator (signed
  // transfer.success webhook → the real endpoint).
  await page.goto("/dev/payout")
  await page.getByRole("button", { name: "Simulate a successful bank transfer" }).first().click()
  await expect(page.getByText(/E2E journey payout/i).first()).toBeHidden({ timeout: 30_000 })

  await page.goto("/studio/earnings")
  await expect(page.getByText("On its way")).toBeVisible()
  await ctx.close()
})
