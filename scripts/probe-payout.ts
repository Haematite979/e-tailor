import { chromium } from "@playwright/test"

/* Probe the payout request flow as Amaka, capturing every toast. */

async function main() {
  const browser = await chromium.launch()
  const ctx = await browser.newContext({ storageState: "e2e/.auth/amaka.json" })
  const page = await ctx.newPage()

  page.on("console", (m) => {
    if (m.type() === "error") console.log("[console]", m.text().slice(0, 150))
  })

  await page.goto("http://localhost:3100/studio/earnings")

  await page.getByLabel("Amount (₦)").fill("5000")
  await page.getByLabel("Note (optional)").fill("Probe payout")
  await page.getByRole("button", { name: "Request payout" }).click()

  // Capture any toast text for 8s.
  for (let i = 0; i < 16; i++) {
    await page.waitForTimeout(500)
    const toasts = await page.locator("[data-sonner-toast]").allTextContents()
    if (toasts.length) {
      console.log("TOASTS:", JSON.stringify(toasts))
      break
    }
  }
  const alerts = await page.locator("[role=alert]").allTextContents()
  console.log("ALERTS:", JSON.stringify(alerts.filter((a) => a.trim())))

  await page.screenshot({ path: "/tmp/probe-payout.png" })
  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
