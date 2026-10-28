import { chromium } from "@playwright/test"

/* Replicate the seo spec's exact request sequence on a fresh server:
 * robots → sitemap → home + assets → browser goto storefront. */

async function main() {
  // API-context-like plain fetches first (like the request fixture).
  for (const p of ["/robots.txt", "/sitemap.xml", "/", "/og-default.png", "/icon.svg"]) {
    const r = await fetch("http://localhost:3100" + p)
    await r.text()
    console.log("prefetch", p, r.status)
  }

  const browser = await chromium.launch()
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  const res = await page.goto("http://localhost:3100/tailors/amaka-stitches")
  const raw = await res!.text()
  console.log("browser goto:", raw.includes("AggregateRating") ? "RATED" : "UNRATED")
  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
