import { chromium } from "playwright"
async function main() {
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  await page.goto("http://localhost:3100/tailors/amaka-stitches", { waitUntil: "networkidle", timeout: 60_000 })
  await page.waitForTimeout(500)
  await page.screenshot({ path: "/home/z/my-project/tool-results/d115-storefront.png", fullPage: true })
  console.log("shot d115-storefront (amaka-stitches)")
  await page.goto("http://localhost:3100/services/bespoke-ankara-midi-dress", { waitUntil: "networkidle", timeout: 60_000 })
  await page.waitForTimeout(500)
  await page.screenshot({ path: "/home/z/my-project/tool-results/d115-service.png", fullPage: true })
  console.log("shot d115-service (bespoke-ankara-midi-dress)")
  await ctx.close()
  await browser.close()
}
main().catch((e) => { console.error(e); process.exit(1) })
