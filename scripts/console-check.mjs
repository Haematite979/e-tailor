/**
 * Step 16 — console-error check on a plain (unthrottled) production load of
 * the key public pages. Distinguishes real app console errors from
 * Lighthouse CPU-throttling artifacts (ERR_INSUFFICIENT_RESOURCES).
 * Run: node scripts/console-check.mjs [baseUrl]
 */
import { chromium } from "@playwright/test"

const base = process.argv[2] || "http://localhost:3000"
const pages = [
  "/",
  "/search",
  "/categories/dresses",
  "/tailors/amaka-stitches",
  "/services/bespoke-ankara-midi-dress",
]

;(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox"] })
  const ctx = await browser.newContext()
  let total = 0
  for (const path of pages) {
    const page = await ctx.newPage()
    const errors = []
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text().slice(0, 140))
    })
    page.on("pageerror", (err) => errors.push("PAGEERROR: " + String(err).slice(0, 140)))
    page.on("requestfailed", (req) => {
      // ERR_ABORTED on ?_rsc= requests is Next router prefetch
      // cancellation on navigation/close — normal, not an app error.
      const fail = req.failure()?.errorText || ""
      if (fail === "net::ERR_ABORTED") return
      errors.push("REQFAIL: " + req.url().slice(-60) + " " + fail)
    })
    await page.goto(base + path, { waitUntil: "networkidle", timeout: 30000 }).catch((e) =>
      errors.push("GOTO: " + e.message.slice(0, 80)),
    )
    await page.waitForTimeout(800)
    console.log(`${path.padEnd(42)} ${errors.length === 0 ? "CLEAN" : errors.length + " issue(s)"}`)
    errors.slice(0, 4).forEach((e) => console.log("   -", e))
    total += errors.length
    await page.close()
  }
  await browser.close()
  console.log(total === 0 ? "ALL CLEAN" : `TOTAL: ${total}`)
  process.exit(total === 0 ? 0 : 1)
})()
