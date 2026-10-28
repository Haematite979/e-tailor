import { chromium } from "@playwright/test"

/* Watch the ld+json scripts over time to find when aggregateRating
 * disappears from the DOM. */

async function main() {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  await page.goto("http://localhost:3100/tailors/amaka-stitches", { waitUntil: "commit" })

  for (const delay of [0, 100, 300, 600, 1000, 2000, 3000]) {
    await page.waitForTimeout(delay === 0 ? 0 : delay - [0, 100, 300, 600, 1000, 2000, 3000][[0, 100, 300, 600, 1000, 2000, 3000].indexOf(delay) - 1])
    const state = await page.evaluate(() => {
      const scripts = [...document.querySelectorAll('script[type="application/ld+json"]')]
      return scripts.map((s) => {
        try {
          const j = JSON.parse(s.textContent ?? "")
          return `${j["@type"]}:${j.aggregateRating ? "RATED" : "unrated"}`
        } catch {
          return "PARSE-FAIL"
        }
      })
    })
    console.log(`t=${delay}ms:`, state.join(" | ") || "NO SCRIPTS")
  }
  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
