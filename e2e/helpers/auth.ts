import type { Page } from "@playwright/test"

/**
 * Shared E2E helpers (Step 16, D-093). Sign-in goes through the real
 * two-step OTP UI: the phone step, then the code step, where the dev
 * delivery mode prints the code right on the page. Nothing is minted
 * or forged — the same path a user takes.
 */

export const PERSONAS = {
  admin: { phone: "08000000001", label: "Admin" },
  amaka: { phone: "08000000002", label: "Amaka" },
  ngozi: { phone: "08012345678", label: "Ngozi" },
} as const

export type PersonaName = keyof typeof PERSONAS

/**
 * Signs in via the OTP UI. `phone` is the local format the form
 * expects (e.g. "0801 234 5678").
 */
export async function signInWithOtp(page: Page, phone: string, nextUrl?: string) {
  const url = nextUrl ? `/signin?callbackUrl=${encodeURIComponent(nextUrl)}` : "/signin"
  await page.goto(url)
  // Static HTML lands long before hydration in the prod build — wait
  // for the JS to be fully loaded before interacting.
  await page.waitForLoadState("networkidle")

  await page.getByLabel("Phone number").fill(phone)
  await page.getByRole("button", { name: "Send code" }).click()

  // Dev delivery renders the code as a button that also fills the
  // input — click it (exercises the affordance itself).
  const codeChip = page.getByRole("button", { name: /Dev build — SMS is off/ })
  await codeChip.waitFor({ state: "visible" })
  await codeChip.click()

  await page.getByRole("button", { name: "Verify and sign in" }).click()
  // next-auth redirect + router push lands on the post-signin target.
  await page.waitForURL((u) => !u.pathname.startsWith("/signin"), { timeout: 30_000 })
}
