import { expect, test } from "@playwright/test"

import { signInWithOtp } from "./helpers/auth"
import { awaitShellReady } from "./helpers/ready"

/**
 * The tailor's front half (Step 16, D-093; spec Section 16: "A tailor
 * can complete onboarding, publish a listing … end to end" — the
 * journey spec covers accept→deliver→payout for an existing tailor).
 *
 * A brand-new phone signs up through the real OTP flow, walks the whole
 * six-step onboarding wizard (basics, map pin, portfolio, private KYC,
 * bank, review), an admin verifies the application in the KYC queue,
 * and the fresh studio publishes its first listing — which must be
 * live on the public storefront.
 */

const BUSINESS = "Sapphire Atelier"
const PHONE = "08099900416" // never seeded — auto-signup creates the user
const PHOTOS = [1, 2, 3, 4, 5].map((n) => `scripts/test-uploads/portfolio-${n}.png`)

test.describe.configure({ mode: "serial" })

test("signup and complete the onboarding wizard", async ({ browser }) => {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()

  await signInWithOtp(page, PHONE)
  await page.goto("/studio/onboarding")
  await expect(page.getByRole("heading", { name: /Sell your craft/i })).toBeVisible()

  // 1 — basics
  await page.getByLabel("Business name").fill(BUSINESS)
  await page
    .getByLabel("About your studio")
    .fill("Bespoke evening wear and traditional styles, twelve years of experience, lined bodices and hand-finished seams.")
  const chips = page.getByRole("group", { name: "Categories" }).getByRole("button")
  await chips.filter({ hasText: /^Dresses/ }).click()
  await chips.filter({ hasText: /^Traditional wear/ }).click()
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page.getByLabel("Workshop address")).toBeVisible()

  // 2 — location & hours (map pin via a real map click)
  await page.getByLabel("Workshop address").fill("5 Allen Avenue, Ikeja, Lagos")
  const map = page.getByRole("application", { name: /set your workshop pin/i })
  await page.locator(".leaflet-container").waitFor({ state: "visible", timeout: 20_000 })
  await map.click()
  await expect(page.getByText(/Pin set at/i)).toBeVisible({ timeout: 10_000 })
  await page.getByLabel("Service radius").fill("15")
  await page.getByRole("button", { name: "Continue" }).click()

  // 3 — portfolio (five photos through the real upload API)
  await expect(page.getByText(/0\/5 minimum/)).toBeVisible()
  await page.setInputFiles('input[type="file"][multiple]', PHOTOS)
  await expect(page.getByLabel("Caption for photo 5")).toBeVisible({ timeout: 60_000 })
  await expect(page.getByText(/5\/5 minimum/)).toBeVisible()
  await page.getByRole("button", { name: "Continue" }).click()

  // 4 — private KYC documents (ID accepts pdf, selfie images only)
  await expect(page.getByText("ID document")).toBeVisible()
  await page
    .locator('input[accept="image/jpeg,image/png,image/webp,application/pdf"]')
    .setInputFiles("scripts/test-uploads/id-doc.png")
  await expect(
    page.getByRole("button", { name: "ID document — upload" }).locator("img"),
  ).toBeVisible({ timeout: 30_000 })
  await page
    .locator('input[accept="image/jpeg,image/png,image/webp"]')
    .setInputFiles("scripts/test-uploads/selfie.png")
  await expect(
    page.getByRole("button", { name: "Selfie — upload" }).locator("img"),
  ).toBeVisible({ timeout: 30_000 })
  await page.getByRole("button", { name: "Continue" }).click()

  // 5 — bank (recipient is created with the dev payout provider)
  await expect(page.getByLabel("Bank")).toBeVisible()
  await page.getByLabel("Bank").selectOption({ label: "Guaranty Trust Bank (GTBank)" })
  await page.getByLabel("Account number").fill("0123456789")
  await page.getByLabel("Account name").fill(BUSINESS)
  await page.getByRole("button", { name: "Continue" }).click()
  await expect(page.getByRole("button", { name: "Submit for review" })).toBeVisible({
    timeout: 30_000,
  })

  // 6 — review + agreement
  await page.getByRole("checkbox").click()
  await page.getByRole("button", { name: "Submit for review" }).click()
  await expect(page.getByRole("heading", { name: /under review|Sapphire/i })).toBeVisible({
    timeout: 30_000,
  })
  // Persist the session — the listing test reuses it instead of a
  // second OTP (the phone is capped at 1 code/minute).
  await ctx.storageState({ path: "e2e/.auth/sapphire.json" })
  await ctx.close()
})

test("admin verifies the application in the KYC queue", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: "e2e/.auth/admin.json" })
  const page = await ctx.newPage()

  await page.goto("/admin/kyc")
  await awaitShellReady(page)
  const card = page.getByRole("link", { name: new RegExp(BUSINESS) })
  await expect(card).toBeVisible()
  await card.click()

  await expect(page.getByRole("heading", { name: BUSINESS })).toBeVisible()
  // The private documents render through their signed URLs.
  await expect(page.getByRole("img", { name: "ID document" })).toBeVisible()
  await page.getByRole("button", { name: /Approve & verify/i }).click()
  await page.getByRole("button", { name: "Yes, verify" }).click()
  await expect(page.getByText(/is verified and live/i)).toBeVisible({ timeout: 30_000 })

  // The queue no longer lists the application.
  await page.goto("/admin/kyc")
  await expect(page.getByRole("link", { name: new RegExp(BUSINESS) })).toHaveCount(0)
  await ctx.close()
})

test("verified studio publishes its first listing — live on the storefront", async ({ browser }) => {
  // Reuse the session persisted by the wizard test (their TAILOR role
  // is read live from the DB, so approval needs no re-auth).
  const tailorCtx = await browser.newContext({ storageState: "e2e/.auth/sapphire.json" })
  const page = await tailorCtx.newPage()

  await page.goto("/studio")
  await awaitShellReady(page)
  await expect(page.getByText(/Verified/i).first()).toBeVisible()

  await page.goto("/studio/listings")
  await awaitShellReady(page)
  await page.getByRole("link", { name: /New service/i }).click()
  await expect(page.getByRole("heading", { name: "New service" })).toBeVisible()

  // 1 — basics
  await page.getByLabel("Service title").fill("Silk evening gown")
  await page.getByRole("combobox", { name: "Category" }).click()
  await page.getByRole("option", { name: "Dresses" }).click()
  await page
    .getByLabel("Description")
    .fill("Fully lined silk gowns with boned bodices. Two fittings included; bring your own fabric or choose from our silk library.")
  await page.getByLabel("Base price (₦)").fill("45000")
  await page.getByLabel("Turnaround (days)").fill("14")
  await page.getByLabel("Revisions included").fill("1")
  await page.getByRole("button", { name: /Create draft & continue/i }).click()

  // 2 — photos
  await expect(page.getByText("Add photos")).toBeVisible()
  await page.setInputFiles('input[type="file"][multiple]', ["scripts/test-uploads/portfolio-6.png"])
  await expect(page.getByRole("button", { name: /Remove photo 1/i })).toBeVisible({
    timeout: 30_000,
  })
  await page.getByRole("button", { name: "Continue" }).click()

  // 3 — packages & add-ons (optional — skip)
  await page.getByRole("button", { name: "Continue" }).click()

  // 4 — fulfilment + publish
  await page.getByRole("checkbox", { name: "Customer drops off" }).click()
  await page.getByRole("switch", { name: "Publish" }).click()
  await page.getByRole("button", { name: "Publish service" }).click()
  await expect(page).toHaveURL(/\/studio\/listings/, { timeout: 30_000 })
  await expect(page.getByText("Silk evening gown").first()).toBeVisible()

  // The public storefront carries the live service.
  await page.goto(`/tailors/sapphire-atelier`)
  await expect(page.getByRole("heading", { level: 1, name: BUSINESS })).toBeVisible()
  const serviceLink = page.getByRole("link", { name: /Silk evening gown/i }).first()
  await expect(serviceLink).toBeVisible()
  await serviceLink.click()
  await expect(page.getByRole("heading", { level: 1, name: /Silk evening gown/i })).toBeVisible()
  await tailorCtx.close()
})
