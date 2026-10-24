/**
 * Visual check: screenshot the live Fitisha site (light + dark, mobile + desktop)
 * to verify the doodle system renders as intended.
 */
import { chromium } from "playwright"

const BASE = process.env.BASE_URL ?? "https://e-tailor.onrender.com"
const OUT = "/home/z/my-project/tool-results"

async function main() {
  const browser = await chromium.launch()
  for (const [name, vp, theme] of [
    ["home-desktop-light", { width: 1440, height: 900 }, "light"],
    ["home-desktop-dark", { width: 1440, height: 900 }, "dark"],
    ["home-mobile", { width: 390, height: 844 }, "light"],
    ["signin", { width: 1440, height: 900 }, "light"],
  ] as const) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 })
    const page = await ctx.newPage()
    await page.emulateMedia({ colorScheme: theme })
    await page.goto(BASE, { waitUntil: "networkidle", timeout: 60_000 })
    await page.waitForTimeout(800)
    await page.screenshot({ path: `${OUT}/${name}.png` })
    if (name === "signin") {
      await page.goto(`${BASE}/signin`, { waitUntil: "networkidle", timeout: 60_000 })
      await page.waitForTimeout(800)
      await page.screenshot({ path: `${OUT}/signin.png` })
    }
    await ctx.close()
    console.log(`shot ${name}`)
  }
  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
