import type { Page } from "@playwright/test"

/**
 * Dev-delivery sign-in through the real UI (also exercises the OTP forms'
 * labels, focus handling and demo-account chips). In dev SMS mode the
 * request response carries the code and the form renders a click-to-fill
 * chip — we click it rather than parsing, so the test mirrors what a dev
 * user actually does.
 *
 * The OTP endpoint rate-limits 1 request per phone per 60s, so specs
 * never call this directly — global-setup signs each role in ONCE and
 * the specs reuse the saved storageState (see .auth/).
 */
export async function signIn(page: Page, phone: string, nextPath?: string) {
  await page.goto(nextPath ? `/signin?callbackUrl=${encodeURIComponent(nextPath)}` : "/signin")
  await page.getByLabel("Phone number").fill(phone)
  await page.getByRole("button", { name: "Send code" }).click()
  // Dev-delivery chip: "Dev build — SMS is off. Code: 123456" — click fills it
  const chip = page.locator("button", { hasText: "Dev build — SMS is off" })
  try {
    await chip.waitFor({ state: "visible", timeout: 10_000 })
  } catch {
    // Rate-limited by an immediately preceding run (1/phone/60s) —
    // wait out the window and request again.
    await page.waitForTimeout(61_000)
    await page.getByRole("button", { name: "Send code" }).click()
    await chip.waitFor({ state: "visible", timeout: 10_000 })
  }
  await chip.click()
  await page.getByRole("button", { name: "Verify and sign in" }).click()
  await page.waitForURL((u) => !u.pathname.startsWith("/signin"), { timeout: 30_000 })
}

export const PHONE = {
  ngozi: "08012345678", // customer (also a DRAFT tailor)
  amaka: "08000000002", // tailor — Amaka Stitches
  admin: "08000000001",
} as const

/** Saved auth states (created by global-setup, one sign-in per role). */
export const STATE = {
  ngozi: ".auth/ngozi.json",
  amaka: ".auth/amaka.json",
  admin: ".auth/admin.json",
} as const
