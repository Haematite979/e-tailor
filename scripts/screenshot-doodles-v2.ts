/**
 * Visual check v2: denser doodles + spine on multiple pages (local build).
 */
import { chromium } from "playwright"

const BASE = "http://localhost:3000"
const OUT = "/home/z/my-project/tool-results"

const SHOTS: Array<[string, string, "light" | "dark", { width: number; height: number }]> = [
  ["v2-home-light", "/", "light", { width: 1440, height: 900 }],
  ["v2-home-dark", "/", "dark", { width: 1440, height: 900 }],
  ["v2-search", "/search", "light", { width: 1440, height: 900 }],
  ["v2-storefront", "/tailors/amaka-stitches", "light", { width: 1440, height: 900 }],
  ["v2-cart", "/cart", "light", { width: 1440, height: 900 }],
  ["v2-signin", "/signin", "light", { width: 1440, height: 900 }],
]

async function main() {
  const browser = await chromium.launch()
  for (const [name, path, theme, vp] of SHOTS) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1 })
    const page = await ctx.newPage()
    await page.emulateMedia({ colorScheme: theme })
    const res = await page.goto(BASE + path, { waitUntil: "networkidle", timeout: 30_000 })
    if (!res || res.status() >= 400) {
      console.log(`SKIP ${name} (HTTP ${res?.status()})`)
      await ctx.close()
      continue
    }
    await page.waitForTimeout(600)
    await page.screenshot({ path: `${OUT}/${name}.png` })
    console.log(`shot ${name}`)
    await ctx.close()
  }
  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
