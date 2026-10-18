import { chromium } from "@playwright/test"
import { mkdirSync, existsSync, statSync, unlinkSync } from "node:fs"

/**
 * One sign-in per role per suite run (the OTP endpoint rate-limits
 * 1 request / phone / 60s — per-test sign-ins would trip it). States are
 * saved as storageState files that the specs reuse.
 *
 * A state is reused only when BOTH hold:
 *  - younger than 20 minutes (avoids OTP re-requests on back-to-back runs)
 *  - still signed in — verified by loading the role's home and finding the
 *    account-menu marker. A database re-seed rotates every user id, which
 *    invalidates JWT sessions no matter how fresh the cookie file is;
 *    the verification turns that into a clean re-sign-in instead of a
 *    suite full of silent signed-out redirects.
 *
 * States live in .auth/ at the project root — NOT under test-results/,
 * which Playwright wipes at the start of every run.
 */
const STATE_TTL_MS = 20 * 60 * 1000

async function stateStillSignedIn(browser, base, statePath, next) {
  const ctx = await browser.newContext({ storageState: statePath })
  const page = await ctx.newPage()
  try {
    await page.goto(`${base}${next}`, { waitUntil: "domcontentloaded" })
    // The header's account menu carries an sr-only "signed in as" marker;
    // signed-out renders "Sign in" links instead.
    await page
      .locator("text=Account menu — signed in as")
      .first()
      .waitFor({ state: "visible", timeout: 5_000 })
    return true
  } catch {
    return false
  } finally {
    await ctx.close()
  }
}

export default async function globalSetup() {
  const base = process.env.E2E_BASE_URL ?? "http://localhost:3000"
  mkdirSync(".auth", { recursive: true })
  const browser = await chromium.launch({ args: ["--no-sandbox"] })

  const roles = [
    { phone: "08012345678", state: ".auth/ngozi.json", next: "/account" },
    { phone: "08000000002", state: ".auth/amaka.json", next: "/studio/orders" },
    { phone: "08000000001", state: ".auth/admin.json", next: "/admin" },
  ]

  for (const role of roles) {
    if (existsSync(role.state)) {
      const age = Date.now() - statSync(role.state).mtimeMs
      if (age < STATE_TTL_MS) {
        const ok = await stateStillSignedIn(browser, base, role.state, role.next)
        if (ok) {
          console.log(`[global-setup] reusing ${role.state} (${Math.round(age / 1000)}s old, verified)`)
          continue
        }
        console.log(`[global-setup] ${role.state} stale (session invalid — re-seed?) → re-signing in`)
      }
      unlinkSync(role.state)
    }
    const ctx = await browser.newContext()
    const page = await ctx.newPage()
    await page.goto(`${base}/signin?callbackUrl=${encodeURIComponent(role.next)}`)
    await page.getByLabel("Phone number").fill(role.phone)
    await page.getByRole("button", { name: "Send code" }).click()
    const chip = page.locator("button", { hasText: "Dev build — SMS is off" })
    try {
      await chip.waitFor({ state: "visible", timeout: 10_000 })
    } catch {
      // Most likely the per-phone window (1/60s) from a run moments ago.
      await page.waitForTimeout(61_000)
      await page.getByRole("button", { name: "Send code" }).click()
      try {
        await chip.waitFor({ state: "visible", timeout: 10_000 })
      } catch {
        throw new Error(
          "[global-setup] sign-in still rate-limited. The OTP endpoint allows " +
            "10 requests/hour per IP (in-memory). Restart the production " +
            "server to clear the dev limiter, or wait out the window.",
        )
      }
    }
    await chip.click()
    await page.getByRole("button", { name: "Verify and sign in" }).click()
    await page.waitForURL((u) => !u.pathname.startsWith("/signin"), { timeout: 30_000 })
    await ctx.storageState({ path: role.state })
    await ctx.close()
    console.log(`[global-setup] signed in ${role.phone} → ${role.state}`)
  }

  await browser.close()
}
