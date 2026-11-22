import { chromium } from "playwright"

async function main() {
  const browser = await chromium.launch()
  for (const width of [768, 900, 1024, 1100]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    await page.goto("http://localhost:3100/", { waitUntil: "networkidle", timeout: 60000 })
    await page.waitForTimeout(300)
    const res = await page.evaluate(() => {
      const header = document.querySelector("header") as HTMLElement
      const pills = [...header.querySelectorAll("div")].filter((d) => {
        const cs = getComputedStyle(d)
        return parseFloat(cs.borderRadius) > 1000 && cs.boxShadow !== "none" && d.getBoundingClientRect().height > 20
      })
      const rects = pills.map((p) => {
        const r = p.getBoundingClientRect()
        return { label: (p.textContent ?? "").trim().slice(0, 16), x: Math.round(r.x), w: Math.round(r.width), right: Math.round(r.right) }
      })
      return { rects, overflowX: document.documentElement.scrollWidth > window.innerWidth }
    })
    console.log(width, JSON.stringify(res))
    await page.close()
  }
  await browser.close()
}

main().catch((e) => { console.error(e); process.exit(1) })
