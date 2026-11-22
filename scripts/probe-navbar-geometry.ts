/**
 * Geometry probe (D-113): measure the floating-pill navbar islands with
 * boundingBox() — exact heights, gutters and vertical alignment, no VLM
 * guesswork. Runs against the standalone build on :3100.
 */
import { chromium } from "playwright"

const BASE = process.env.BASE_URL ?? "http://localhost:3100"

async function main() {
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto(`${BASE}/`, { waitUntil: "networkidle", timeout: 60_000 })
  await page.waitForTimeout(400)

  const pills = await page.evaluate(() => {
    const header = document.querySelector("header")
    if (!header) return []
    const row = header.firstElementChild as HTMLElement
    const out: Array<Record<string, number | string>> = []
    const stack: Element[] = [row]
    while (stack.length) {
      const el = stack.pop() as Element
      for (const child of el.children) {
        const cs = getComputedStyle(child as HTMLElement)
        const r = child.getBoundingClientRect()
        if (parseFloat(cs.borderRadius) > 1000 && cs.boxShadow !== "none" && r.height > 20) {
          out.push({
            label: (child.textContent ?? "").trim().slice(0, 30),
            x: Math.round(r.x), y: Math.round(r.y),
            w: Math.round(r.width), h: Math.round(r.height),
          })
        } else {
          stack.push(child)
        }
      }
    }
    return out.sort((a, b) => (a.x as number) - (b.x as number))
  })

  console.log("pill islands (x, y, w, h):")
  for (const p of pills) console.log(`  ${p.label.padEnd(30)} x=${p.x} y=${p.y} w=${p.w} h=${p.h}`)
  const heights = new Set(pills.map((p) => p.h))
  console.log(`heights: ${[...heights].join(", ")} ${heights.size === 1 ? "UNIFORM" : "MISMATCH"}`)
  const vp = 1440
  const left = pills.reduce((m, p) => Math.min(m, p.x), 9999)
  const right = pills.reduce((m, p) => Math.max(m, (p.x as number) + (p.w as number)), 0)
  console.log(`left gutter: ${left}px, right gutter: ${vp - right}px`)
  const ys = new Set(pills.map((p) => p.y))
  console.log(`y positions: ${[...ys].join(", ")} ${ys.size === 1 ? "ALIGNED" : "MISALIGNED"}`)

  await browser.close()
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
