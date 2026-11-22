/**
 * D-114 verification: "open for orders" pill removed from the header and
 * the UI-kit section removed from the homepage. DOM assertions + a
 * full-page screenshot + pill geometry re-check (52px islands must be
 * unchanged — the hero underlap math depends on the header height).
 */
import { chromium } from "playwright"

const BASE = process.env.BASE_URL ?? "http://localhost:3100"
const OUT = "/home/z/my-project/tool-results"

async function main() {
  const browser = await chromium.launch()
  const failures: string[] = []

  // Desktop home, light
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  await page.emulateMedia({ colorScheme: "light" })
  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 60_000 })
  await page.waitForTimeout(500)

  // 1. Status pill gone
  const status = await page.getByText("open for orders").count()
  if (status !== 0) failures.push(`"open for orders" still rendered (${status})`)
  else console.log("PASS: no 'open for orders' pill")

  // 2. UI kit section gone
  const kit = await page.locator("#ui-kit").count()
  const kitHeading = await page.getByText("The UI kit").count()
  if (kit !== 0 || kitHeading !== 0) failures.push(`UI kit section still present (#ui-kit=${kit}, heading=${kitHeading})`)
  else console.log("PASS: no UI kit section")

  // 3. Footer link fixed
  const footerCta = await page.locator('footer a[href="/studio/onboarding"]').count()
  if (footerCta !== 1) failures.push(`footer Become-a-tailor link wrong (${footerCta})`)
  else console.log("PASS: footer CTA -> /studio/onboarding")

  // 4. Pill geometry: header pills still 54px tall (D-113 verified:
  // 44px h-11 content + 8px py-1 + 2px border), uniform
  const pills = await page.evaluate(() => {
    const header = document.querySelector("header")
    if (!header) return []
    return Array.from(header.querySelectorAll("div"))
      .filter((d) => {
        if (getComputedStyle(d).display === "none") return false // mobile island hidden on desktop
        return (d.className as string).includes("shadow-float")
      })
      .map((d) => {
        const r = d.getBoundingClientRect()
        return { h: Math.round(r.height), w: Math.round(r.width) }
      })
  })
  console.log("visible pills:", JSON.stringify(pills))
  if (pills.length < 1) failures.push("no floating pills found in header")
  for (const p of pills) {
    if (p.h !== 54) failures.push(`pill height drifted: ${p.h}px (expected 54)`)
  }
  if (!failures.some((f) => f.includes("height"))) console.log("PASS: all pills 54px tall")

  // 5. Header in-flow height 78px (12 + 54 + 12) — hero underlap math
  const headerH = await page.evaluate(() => Math.round(document.querySelector("header")!.getBoundingClientRect().height))
  if (headerH !== 78) failures.push(`header height ${headerH}px (expected 78 — hero underlap math)`)
  else console.log("PASS: header in-flow height 78px")

  // 6. Hero content not obscured: h1 top edge below the pills
  const overlap = await page.evaluate(() => {
    const h1 = document.querySelector("h1")!
    const hr = h1.getBoundingClientRect()
    return hr.top >= 78
  })
  if (!overlap) failures.push("hero h1 starts above the header pills")
  else console.log("PASS: hero h1 clears the pills")

  // 7. No seam: hero surface fully reaches y=0 behind the header
  const seam = await page.evaluate(() =>
    Math.round(document.querySelector("section")!.getBoundingClientRect().top)
  )
  if (seam !== 0) failures.push(`hero top at ${seam}px (expected 0 — no bg seam behind navbar)`)
  else console.log("PASS: hero surface starts at y=0 (no seam)")

  await page.screenshot({ path: `${OUT}/d114-home-light.png`, fullPage: true })
  console.log("shot d114-home-light (fullPage)")

  // Mobile: hamburger pill still first, no status pill
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const mpage = await mctx.newPage()
  await mpage.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 60_000 })
  const mStatus = await mpage.getByText("open for orders").count()
  if (mStatus !== 0) failures.push("mobile still shows status pill")
  else console.log("PASS: mobile free of status pill")
  await mpage.screenshot({ path: `${OUT}/d114-home-mobile.png` })
  await mctx.close()
  await ctx.close()
  await browser.close()

  if (failures.length) {
    console.error("\nFAILURES:\n- " + failures.join("\n- "))
    process.exit(1)
  }
  console.log("\nD-114 verification: ALL PASS")
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
