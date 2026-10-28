import { chromium } from "@playwright/test"

/* Which persona's UI signin poisons the storefront render? Try each in
 * isolation on a fresh server. Usage: bun scripts/probe-persona.ts <amaka|ngozi|admin> */

const PHONES: Record<string, string> = {
  admin: "08000000001",
  amaka: "08000000002",
  ngozi: "08012345678",
}

async function main() {
  const who = process.argv[2] ?? "amaka"
  const browser = await chromium.launch()
  const page = await browser.newPage()
  await page.goto("http://localhost:3100/signin")
  await page.waitForLoadState("networkidle")
  await page.getByLabel("Phone number").fill(PHONES[who])
  await page.getByRole("button", { name: "Send code" }).click()
  const chip = page.getByRole("button", { name: /Dev build — SMS is off/ })
  await chip.waitFor({ state: "visible" })
  await chip.click()
  await page.getByRole("button", { name: "Verify and sign in" }).click()
  await page.waitForURL((u) => !u.pathname.startsWith("/signin"), { timeout: 30_000 })
  console.log("signed in as", who, "->", page.url())
  await browser.close()

  const r = await fetch("http://localhost:3100/tailors/amaka-stitches")
  const h = await r.text()
  console.log("storefront after", who, "signin:", h.includes("AggregateRating") ? "RATED" : "UNRATED")
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
