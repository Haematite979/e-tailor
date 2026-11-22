import { chromium } from "playwright"
async function main() {
  const browser = await chromium.launch()
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
  await page.goto("http://localhost:3100/tailors/amaka-stitches", { waitUntil: "networkidle", timeout: 60_000 })
  await page.getByRole("tab", { name: "Reviews" }).click()
  await page.waitForTimeout(500)
  const rows = await page.locator('[aria-label*="out of 5 stars"]').count()
  console.log("StarRating rows found:", rows)
  const fills = await page.evaluate(() => {
    const el = document.querySelector('[aria-label*="out of 5 stars"]')!
    return Array.from(el.querySelectorAll("svg")).map((s) => {
      const cs = getComputedStyle(s)
      return { fill: cs.fill, color: cs.color, w: Math.round(s.getBoundingClientRect().width) }
    })
  })
  console.log("star svg computed styles:", JSON.stringify(fills, null, 0))
  const first = page.locator('[aria-label*="out of 5 stars"]').first()
  await first.scrollIntoViewIfNeeded()
  await page.waitForTimeout(300)
  await page.screenshot({ path: "/home/z/my-project/tool-results/d115-reviews-tab.png", fullPage: true })
  console.log("shot d115-reviews-tab.png")
  await browser.close()
}
main().catch((e) => { console.error(e); process.exit(1) })
