/**
 * Visual check (D-113): the floating-pill navbar after the navbar.gallery
 * "Zenwood" inspo — light/dark, desktop/mobile, home (hero underlap) and a
 * secondary page. Also captures the signed-in state (icon pill + avatar)
 * via the dev OTP rail.
 */
import { chromium } from "playwright"

const BASE = process.env.BASE_URL ?? "http://localhost:3100"
const OUT = "/home/z/my-project/tool-results"

async function main() {
  const browser = await chromium.launch()
  const shots: Array<[string, { width: number; height: number }, "light" | "dark", string]> = [
    ["nav-home-light", { width: 1440, height: 900 }, "light", "/"],
    ["nav-home-dark", { width: 1440, height: 900 }, "dark", "/"],
    ["nav-home-mobile", { width: 390, height: 844 }, "light", "/"],
    ["nav-search-light", { width: 1440, height: 900 }, "light", "/search?q=ankara"],
    ["nav-tablet", { width: 834, height: 1112 }, "light", "/"],
  ]
  for (const [name, vp, theme, path] of shots) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 })
    const page = await ctx.newPage()
    await page.emulateMedia({ colorScheme: theme })
    await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 60_000 })
    await page.waitForTimeout(600)
    await page.screenshot({ path: `${OUT}/${name}.png` })
    await ctx.close()
    console.log(`shot ${name}`)
  }

  // Signed-in desktop (Ngozi, customer): icon pill (messages/bell/cart/theme) + avatar.
  // Borrows the exact OTP flow from e2e-requests.ts (dev persona + inline code).
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  await page.goto(`${BASE}/signin`, { waitUntil: "networkidle" })
  await page.getByRole("button", { name: "Ngozi · customer" }).click()
  await page.getByRole("button", { name: "Send code" }).click()
  const codeText = await page
    .locator("text=/Code:\\s*\\d{6}/")
    .first()
    .waitFor({ timeout: 20_000 })
    .then(() => page.locator("text=/Code:\\s*\\d{6}/").first().textContent())
  const code = codeText?.match(/\d{6}/)?.[0]
  if (!code) throw new Error("dev code not found on the page")
  await page.locator('input[inputmode="numeric"]').fill(code)
  await page.getByRole("button", { name: /verify|sign in/i }).click()
  await page.waitForURL((u) => !u.pathname.startsWith("/signin"), { timeout: 15_000 })
  // networkidle never fires once signed in — the SSE events stream stays
  // open (LiveBadges). Wait for the DOM instead, then settle.
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 30_000 })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${OUT}/nav-signedin.png` })
  console.log("shot nav-signedin")
  await ctx.close()

  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
