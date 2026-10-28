import { chromium } from "@playwright/test"

/* Probe: what happens on /signin in the prod build — console errors,
   network, and whether the OTP request fires at all. */

const base = "http://localhost:3100"

async function main() {
  const browser = await chromium.launch()
  const page = await browser.newPage()

  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") console.log("[console]", m.type(), m.text().slice(0, 200))
  })
  page.on("pageerror", (e) => console.log("[pageerror]", String(e).slice(0, 300)))
  page.on("request", (r) => {
    if (r.url().includes("otp")) console.log("[request]", r.method(), r.url())
  })
  page.on("response", (r) => {
    if (r.url().includes("otp")) console.log("[response]", r.status(), r.url())
  })

  await page.goto(base + "/signin")
  await page.waitForLoadState("networkidle")
  await page.waitForTimeout(3000)

  await page.getByLabel("Phone number").fill("08012345678")
  await page.getByRole("button", { name: "Send code" }).click()
  await page.waitForTimeout(4000)

  console.log("url now:", page.url())
  console.log("input value:", await page.getByLabel("Phone number").inputValue())
  const chip = await page.getByRole("button", { name: /Dev build — SMS is off/ }).count()
  console.log("dev code chip count:", chip)
  await page.screenshot({ path: "/tmp/probe-signin.png" })

  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
