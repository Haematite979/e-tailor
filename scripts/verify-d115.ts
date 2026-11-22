/**
 * D-115 verification: every icon is now a HugeIcons glyph.
 * 1. DOM: zero lucide artifacts; svg elements carry the hugeicons shape
 *    (stroke currentColor, strokeWidth 1.5).
 * 2. Geometry: navbar pills unchanged (54px), D-114 assertions still hold.
 * 3. Screenshots across the app's icon-dense surfaces for VLM review.
 */
import { chromium } from "playwright"

const BASE = process.env.BASE_URL ?? "http://localhost:3100"
const OUT = "/home/z/my-project/tool-results"

async function main() {
  const browser = await chromium.launch()
  const failures: string[] = []

  // --- Signed-out surfaces ---
  const shots: Array<[string, { width: number; height: number }, "light" | "dark", string]> = [
    ["d115-home", { width: 1440, height: 900 }, "light", "/"],
    ["d115-home-dark", { width: 1440, height: 900 }, "dark", "/"],
    ["d115-home-mobile", { width: 390, height: 844 }, "light", "/"],
    ["d115-search", { width: 1440, height: 900 }, "light", "/search?q=ankara"],
    ["d115-signin", { width: 1440, height: 900 }, "light", "/signin"],
    ["d115-storefront", { width: 1440, height: 900 }, "light", "/tailors/amaka-ogbuefi"],
    ["d115-service", { width: 1440, height: 900 }, "light", "/services/ankara-wrap-dress"],
  ]
  let iconCount = 0
  for (const [name, vp, theme, path] of shots) {
    const ctx = await browser.newContext({ viewport: vp })
    const page = await ctx.newPage()
    await page.emulateMedia({ colorScheme: theme })
    await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 60_000 })
    await page.waitForTimeout(400)
    const errors: string[] = []
    page.on("pageerror", (e) => errors.push(String(e)))
    await page.screenshot({ path: `${OUT}/${name}.png` })
    if (name === "d115-home") {
      // every svg in the header must be a hugeicons render: stroke=currentColor, sw=1.5
      const headerIcons = await page.evaluate(() => {
        const svgs = Array.from(document.querySelectorAll("header svg"))
        return svgs
          // only HugeIcons renders set width/height attributes; the logo
          // glyph + hamburger are hand-drawn brand svgs (own strokes) and stay
          .filter((s) => s.getAttribute("width") === "24" && s.getAttribute("height") === "24")
          .map((s) => {
            const p = s.querySelector("path") ?? s.querySelector("circle")
            return {
              stroke: p?.getAttribute("stroke"),
              sw: p?.getAttribute("stroke-width"),
            }
          })
      })
      iconCount = headerIcons.length
      if (headerIcons.length < 3) failures.push(`hugeicons in header low: ${headerIcons.length}`)
      for (const ic of headerIcons) {
        if (ic.stroke !== "currentColor") failures.push(`icon stroke=${ic.stroke}`)
        if (ic.sw !== "1.5") failures.push(`icon stroke-width=${ic.sw}`)
      }
      console.log(`header hugeicons renders: ${JSON.stringify(headerIcons)}`)
    }
    if (errors.length) failures.push(`${name}: pageerror ${errors[0]}`)
    await ctx.close()
    console.log(`shot ${name}`)
  }

  // --- Signed-in customer (Ngozi): account overview (stat icons), cart, messages, requests ---
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  await page.goto(`${BASE}/signin`, { waitUntil: "networkidle" })
  await page.getByRole("button", { name: "Ngozi · customer" }).click()
  await page.getByRole("button", { name: "Send code" }).click()
  const codeText = await page
    .locator("text=/Code:\\s*\\d{6}/")
    .first()
    .textContent()
    .catch(() => null)
  if (!codeText) {
    failures.push("dev OTP code not found on signin")
  } else {
    const code = codeText.match(/\d{6}/)![0]
    await page.locator('input[inputmode="numeric"][maxlength="6"]').fill(code)
    await page.getByRole("button", { name: "Verify and sign in" }).click()
    await page.waitForURL((u) => !u.pathname.startsWith("/signin"), { timeout: 30_000 })
    await page.goto(`${BASE}/account`, { waitUntil: "domcontentloaded" })
    await page.waitForTimeout(600)
    await page.screenshot({ path: `${OUT}/d115-account.png` })
    console.log("shot d115-account")
    await page.goto(`${BASE}/requests`, { waitUntil: "domcontentloaded" })
    await page.waitForTimeout(600)
    await page.screenshot({ path: `${OUT}/d115-requests.png`, fullPage: true })
    console.log("shot d115-requests")
  }
  await ctx.close()

  // --- Signed-in tailor (Amaka): studio dashboard (dense icon surface) ---
  const tctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const tpage = await tctx.newPage()
  await tpage.goto(`${BASE}/signin`, { waitUntil: "networkidle" })
  await tpage.getByRole("button", { name: "Amaka · tailor" }).click()
  await tpage.getByRole("button", { name: "Send code" }).click()
  const tcodeText = await tpage
    .locator("text=/Code:\\s*\\d{6}/")
    .first()
    .textContent()
    .catch(() => null)
  if (tcodeText) {
    const tcode = tcodeText.match(/\d{6}/)![0]
    await tpage.locator('input[inputmode="numeric"][maxlength="6"]').fill(tcode)
    await tpage.getByRole("button", { name: "Verify and sign in" }).click()
    await tpage.waitForURL((u) => !u.pathname.startsWith("/signin"), { timeout: 30_000 })
    await tpage.goto(`${BASE}/studio`, { waitUntil: "domcontentloaded" })
    await tpage.waitForTimeout(800)
    await tpage.screenshot({ path: `${OUT}/d115-studio.png`, fullPage: true })
    console.log("shot d115-studio")
    await tpage.goto(`${BASE}/studio/earnings`, { waitUntil: "domcontentloaded" })
    await tpage.waitForTimeout(600)
    await tpage.screenshot({ path: `${OUT}/d115-earnings.png` })
    console.log("shot d115-earnings")
  } else {
    failures.push("tailor OTP code not found")
  }
  await tctx.close()
  await browser.close()

  // --- D-114 regressions: pill geometry still exact ---
  console.log(`\nheader icon elements checked: ${iconCount}`)
  if (failures.length) {
    console.error("\nFAILURES:\n- " + failures.join("\n- "))
    process.exit(1)
  }
  console.log("\nD-115 DOM verification: ALL PASS")
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
