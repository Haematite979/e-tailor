import { test, expect, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"

import { STATE } from "./auth"

/**
 * Step 16 E2E (spec Section 15): ONE order walked through the entire
 * platform in the production build —
 *
 *   service page → checkout (measurements → fulfilment → review + coupon)
 *   → tailor accepts → escrow payment (dev-sim) → start work → finish
 *   → hand-over code delivery → customer confirms → escrow release
 *   → payout request → bank settlement (dev-sim) → earnings truth.
 *
 * Money is asserted at every hop: the WELCOME10 discount at review, the
 * discounted total at payment, and the payout leg at the end. The
 * checkout steps also get inline axe audits (the one surface Lighthouse
 * can't reach without a session).
 */
const quiet = ["region", "landmark-one-main", "page-has-heading-one", "bypass"]

test("full chain: product → payout", async ({ browser }) => {
  test.setTimeout(300_000)

  /* -------- Phase A — the customer configures and places the order ---- */
  const custCtx = await browser.newContext({ storageState: STATE.ngozi })
  const cust = await custCtx.newPage()

  await cust.goto("/services/bespoke-ankara-midi-dress")
  await expect(cust).toHaveTitle(/Bespoke Ankara midi dress/)

  // Configure: Basic package is the default; order straight to checkout
  await cust.getByRole("button", { name: "Order now — held in escrow" }).click()
  await cust.waitForURL(/\/checkout\?tailor=amaka-stitches/)

  // Step 0 — measurements (dresses: bust, waist, hips, shoulder, lengths)
  const measurements: Record<string, string> = {
    Bust: "96",
    Waist: "78",
    Hips: "102",
    Shoulder: "39",
    "Bodice length": "44",
    "Skirt length": "70",
  }
  for (const [label, value] of Object.entries(measurements)) {
    await cust.getByLabel(`${label} (cm)`).fill(value)
  }
  await expectAxe(cust, "checkout measurements")
  await cust.getByRole("button", { name: /Continue/ }).first().click()

  // Step 1 — fulfilment: tailor delivers to the seeded default address
  await cust.getByRole("radio", { name: /Tailor delivers/ }).check()
  await cust.getByRole("radio", { name: /Flat 4, 17 Alagbon Street/ }).check()
  await expectAxe(cust, "checkout fulfilment")
  await cust.getByRole("button", { name: /Continue/ }).first().click()

  // Step 2 — review: 10% off ₦18,500 → ₦16,650
  await cust.getByLabel("Promo code").fill("WELCOME10")
  await cust.getByRole("button", { name: "Apply" }).click()
  await expect(cust.getByText("WELCOME10").first()).toBeVisible()
  const totalRow = cust.locator("p", { hasText: "Total due to escrow" })
  await expect(totalRow).toBeVisible()
  await expect(totalRow.getByText("₦16,650")).toBeVisible()
  await expectAxe(cust, "checkout review")

  await cust.getByRole("button", { name: "Place order" }).click()
  await cust.waitForURL(/\/account\/orders\/[a-z0-9]+\?placed=1/)

  const orderUrl = cust.url().split("?")[0]
  const orderNumber = (
    await cust.locator(".tnum", { hasText: /^ET-/ }).first().textContent()
  )?.trim()
  expect(orderNumber).toMatch(/^ET-[0-9A-Z]+$/)

  /* -------- Phase B — the tailor accepts, then the customer pays ------ */
  const tailorCtx = await browser.newContext({ storageState: STATE.amaka })
  const tailor = await tailorCtx.newPage()

  await tailor.goto("/studio/orders")
  const orderLink = tailor.locator("a", { hasText: orderNumber! }).first()
  await expect(orderLink).toBeVisible()
  await orderLink.click()
  await tailor.waitForURL(/\/studio\/orders\/[a-z0-9]+/)

  // Accept (mode defaults to "accept"; empty fee → 0, due date suggested)
  await tailor.getByRole("button", { name: "Accept & request payment" }).click()
  await expect(tailor.getByText("Accepted", { exact: false }).first()).toBeVisible({
    timeout: 20_000,
  })

  // Now the escrow payment exists for the customer
  await cust.goto(orderUrl)
  await cust.getByRole("button", { name: "Pay into escrow" }).click()
  await cust.waitForURL(/\/dev\/pay\?reference=/)
  // Simulator re-reads the amount from the DB (visible-match: the page also
  // renders hidden duplicates in metadata)
  await expect(
    cust.getByText("₦16,650").and(cust.locator(":visible")).first(),
  ).toBeVisible()
  await cust
    .getByRole("button", { name: "Simulate a successful payment" })
    .click()
  await cust.waitForURL(/\/account\/orders\//)
  await expect(cust.getByText("Paid — in escrow").first()).toBeVisible({ timeout: 20_000 })

  /* -------- Phase C — the tailor fulfils and delivers ---------------- */
  await tailor.reload()
  await tailor.getByRole("button", { name: "Start work" }).click()
  await expect(tailor.getByText("In progress").first()).toBeVisible({ timeout: 20_000 })
  await tailor.getByRole("button", { name: "Work finished" }).click()
  await expect(tailor.getByText("Ready for delivery").first()).toBeVisible({ timeout: 20_000 })

  // Read the hand-over code from the customer's order page ("On its way
  // to you" card — a standalone 6-digit paragraph)…
  await cust.goto(orderUrl)
  const code = (
    await cust.locator("p", { hasText: /^\d{6}$/ }).first().textContent()
  )?.trim()
  expect(code).toMatch(/^\d{6}$/)

  // …and deliver with it
  await tailor.getByLabel("Customer's confirmation code").fill(code!)
  await tailor.getByRole("button", { name: "Verify code & mark delivered" }).click()
  // Post-delivery panel — appears only once the status flip commits
  await expect(
    tailor.getByText("Delivered — waiting on the customer"),
  ).toBeVisible({ timeout: 20_000 })

  /* -------- Phase D — the customer confirms, escrow releases ---------- */
  await cust.goto(orderUrl)
  const confirmBtn = cust.getByRole("button", { name: "Received, looks good" })
  await expect(confirmBtn).toBeVisible({ timeout: 30_000 })
  await confirmBtn.click()
  await expect(cust.getByText("the tailor has been paid from escrow").first()).toBeVisible({
    timeout: 20_000,
  })

  /* -------- Phase E — the payout rail --------------------------------- */
  await tailor.goto("/studio/earnings")
  await expect(tailor.getByText(/Available/i).first()).toBeVisible()

  await tailor.getByLabel("Amount (₦)").fill("6000")
  const hold = tailor.getByRole("button", { name: "Hold to request payout" })
  if (await hold.isVisible().catch(() => false)) {
    // First payout to a new account: keyboard Enter confirms instantly
    await hold.focus()
    await hold.press("Enter")
  } else {
    await tailor.getByRole("button", { name: "Request payout" }).click()
  }
  // The action refreshes the page on success — the new payout appears as
  // PROCESSING in the list (Amaka's seeded payouts are PAID/FAILED only).
  // Waiting here avoids racing the navigation below.
  await expect(tailor.getByText("PROCESSING").first()).toBeVisible({ timeout: 20_000 })

  // Settle it through the dev bank simulator (the form reloads on
  // success; a PAID payout drops out of the simulator's in-flight list)
  await tailor.goto("/dev/payout")
  const settle = tailor
    .getByRole("button", { name: "Simulate a successful bank transfer" })
    .first()
  await expect(settle).toBeVisible()
  await settle.click()
  await expect(tailor.getByText("No transfers in flight")).toBeVisible({
    timeout: 20_000,
  })

  // The tail end of the rail: the ₦6,000 shows as PAID in earnings
  await tailor.goto("/studio/earnings")
  const payoutRow = tailor.locator("li", { hasText: "₦6,000" }).first()
  await expect(payoutRow).toBeVisible()
  await expect(payoutRow.getByText("PAID", { exact: true })).toBeVisible()
  await expect(tailor.getByText(/Paid out/i).first()).toBeVisible()

  await custCtx.close()
  await tailorCtx.close()
})

async function expectAxe(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .disableRules(quiet)
    .analyze()
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.length}`),
    label,
  ).toEqual([])
}
