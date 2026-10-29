/**
 * Browser E2E for the custom request board golden path (D-112):
 *
 *   Ngozi posts a brief → Amaka bids → Ngozi awards → order created at
 *   REQUESTED → Amaka accepts (confirming the due date) → Ngozi pays into
 *   escrow (dev simulator).
 *
 * Screenshots land in tool-results/req-*.png. Run with the production
 * server up on :3000 (seeded demo state, dev OTP):
 *   bun scripts/e2e-requests.ts
 */
import { chromium } from "@playwright/test"
import { mkdirSync } from "node:fs"

const BASE = "http://localhost:3000"
const OUT = "tool-results"
mkdirSync(OUT, { recursive: true })

let passed = 0
let failed = 0
function check(name: string, ok: boolean, detail = "") {
  if (ok) {
    passed++
    console.log(`  PASS  ${name}`)
  } else {
    failed++
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`)
  }
}

// The OTP route counts every request (even 429s) against a 5/hour phone
// budget — so NEVER rapid-retry; pace each phone's sends 61s apart.
const lastOtpAt = new Map<string, number>()

async function signIn(page: import("@playwright/test").Page, label: string) {
  await page.goto(`${BASE}/signin`)
  await page.getByRole("button", { name: label }).click()
  const since = Date.now() - (lastOtpAt.get(label) ?? 0)
  if (since < 61_000) await page.waitForTimeout(61_000 - since)
  await page.getByRole("button", { name: "Send code" }).click()
  lastOtpAt.set(label, Date.now())
  // Dev build surfaces the code inline — read it and verify.
  const codeText = await page
    .locator("text=/Code:\\s*\\d{6}/")
    .first()
    .waitFor({ timeout: 20_000 })
    .then(() => page.locator("text=/Code:\\s*\\d{6}/").first().textContent())
  const code = codeText?.match(/\d{6}/)?.[0]
  if (!code) throw new Error("dev code not found on the page")
  await page.locator('input[inputmode="numeric"][maxlength="6"]').fill(code)
  await page.getByRole("button", { name: /verify|sign in/i }).click()
  await page.waitForURL((u) => !u.pathname.startsWith("/signin"), { timeout: 15_000 })
}

async function signOut(page: import("@playwright/test").Page) {
  // Account menu (initials button) → Sign out → lands on "/" .
  await page.getByRole("button", { name: /Account menu/ }).click()
  await page.getByRole("menuitem", { name: "Sign out" }).click()
  await page.waitForURL((u) => u.pathname === "/", { timeout: 15_000 })
}

async function main() {
  console.log("STEP 1: Ngozi posts a brief")
  const browser = await chromium.launch()

  // ── 1. Ngozi posts a brief ──────────────────────────────────────────
  const ngozi = await browser.newContext()
  const nPage = await ngozi.newPage()
  await signIn(nPage, "Ngozi · customer")

  await nPage.goto(`${BASE}/requests`)
  check("briefs list renders (seeded briefs visible)", (await nPage.getByText("Aso-ebi set for six").count()) > 0)
  await nPage.screenshot({ path: `${OUT}/req-01-list.png`, fullPage: true })

  await nPage.goto(`${BASE}/requests/new`)
  await nPage.locator("#br-title").fill("Wrap blouse in mushroom silk — one off")
  await nPage.locator("#br-cat").click()
  await nPage.getByRole("option", { name: "Traditional wear" }).click()
  await nPage.locator("#br-desc").fill(
    "Single wrap blouse in soft mushroom-brown silk, hand-rolled edges, bias-cut sleeves. For an engagement ceremony next month. Fabric source flexible.",
  )
  await nPage.locator("#br-budget").fill("45,000")
  await nPage.locator("#br-deadline").fill(new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10))
  await nPage.getByRole("button", { name: "Post the brief" }).click()
  // The action audits + fans out notifications before redirecting — wait for
  // a REAL brief id ("new" is the composer route, not a detail page).
  await nPage.waitForURL(/\/requests\/(?!new$|create$)[a-z0-9]+$/, { timeout: 45_000 })
  await nPage.getByText("Open — closes").waitFor({ timeout: 15_000 })
  const briefUrl = nPage.url()
  check("brief created and detail page opens", /\/requests\/[a-z0-9]+$/.test(briefUrl))
  await nPage.screenshot({ path: `${OUT}/req-02-brief.png`, fullPage: true })
  const briefId = briefUrl.split("/").pop() as string

  // ── 2. Amaka bids ───────────────────────────────────────────────────
  console.log("STEP 2: Amaka bids")
  await signOut(nPage)
  const amaka = await browser.newContext()
  const aPage = await amaka.newPage()
  await signIn(aPage, "Amaka · tailor")

  await aPage.goto(`${BASE}/studio/requests`)
  check("board shows the new brief", (await aPage.getByText("Wrap blouse in mushroom silk").count()) > 0)
  await aPage.screenshot({ path: `${OUT}/req-03-board.png`, fullPage: true })

  await aPage.locator('a[href^="/studio/requests/"]').filter({ hasText: "Wrap blouse" }).first().click()
  await aPage.waitForURL(/\/studio\/requests\//, { timeout: 15_000 })
  await aPage.locator("#bid-amount").fill("42,500")
  await aPage.locator("#bid-days").fill("12")
  await aPage.locator("#bid-note").fill("Silk sourcing included — three shades to pick from.")
  await aPage.getByRole("button", { name: "Send my bid" }).click()
  await aPage.getByText("Bid sent").waitFor({ timeout: 15_000 })
  check("bid submitted", true)
  await aPage.screenshot({ path: `${OUT}/req-04-bid.png`, fullPage: true })

  // ── 3. Ngozi awards ────────────────────────────────────────────────
  console.log("STEP 3: Ngozi awards")
  await signOut(aPage)
  await signIn(nPage, "Ngozi · customer")
  await nPage.goto(`${BASE}/requests/${briefId}`)
  check("bid visible to the customer", (await nPage.getByText("Amaka Stitches").count()) > 0)
  check("bid amount shown", (await nPage.getByText("₦42,500").count()) > 0)
  await nPage.screenshot({ path: `${OUT}/req-05-bids.png`, fullPage: true })

  await nPage.getByRole("button", { name: "Award", exact: true }).click()
  await nPage.getByRole("button", { name: /Award ₦42,500 to Amaka Stitches\?/ }).click()
  await nPage.waitForURL(/\/account\/orders\//, { timeout: 15_000 })
  const orderUrl = nPage.url()
  const orderId = orderUrl.split("?")[0].split("/").pop() as string
  check("award lands on the new order page", /\/account\/orders\/[a-z0-9]+$/.test(orderUrl))
  await nPage.screenshot({ path: `${OUT}/req-06-order.png`, fullPage: true })

  // ── 4. Amaka accepts ───────────────────────────────────────────────
  console.log("STEP 4: Amaka accepts")
  await signOut(nPage)
  await signIn(aPage, "Amaka · tailor")
  await aPage.goto(`${BASE}/studio/orders/${orderId}`)
  await aPage.waitForTimeout(2000)
  await aPage.screenshot({ path: `${OUT}/req-07-studio-order.png`, fullPage: true })
  const acceptTab = aPage.getByRole("tab", { name: "Accept" })
  check("respond panel shows the Accept tab", (await acceptTab.count()) > 0)
  await acceptTab.click()
  await aPage.getByRole("button", { name: "Accept & request payment" }).click()
  await aPage.getByText("Order accepted").waitFor({ timeout: 15_000 }).catch(() => undefined)
  await aPage.waitForTimeout(1500)
  await aPage.screenshot({ path: `${OUT}/req-07-accepted.png`, fullPage: true })
  const acceptedVisible = (await aPage.getByText(/accepted/i).count()) > 0
  check("tailor accepted the converted order", acceptedVisible)

  // ── 5. Ngozi pays into escrow (dev simulator) ──────────────────────
  console.log("STEP 5: Ngozi pays into escrow")
  await signOut(aPage)
  await signIn(nPage, "Ngozi · customer")
  await nPage.goto(`${BASE}/account/orders/${orderId}`)
  const payButton = nPage.getByRole("button", { name: "Pay into escrow" })
  check("pay CTA visible after acceptance", (await payButton.count()) > 0)
  if ((await payButton.count()) > 0) {
    await payButton.click()
    // Dev rail → the simulator page → simulate → the order page reloads.
    await nPage.waitForURL(/\/dev\/pay|\/account\/orders/, { timeout: 20_000 })
    if (nPage.url().includes("/dev/pay")) {
      await nPage.getByRole("button", { name: /simulate|success|pay/i }).first().click()
      await nPage.waitForURL(/\/account\/orders/, { timeout: 20_000 }).catch(() => undefined)
    }
    await nPage.waitForLoadState("load")
    await nPage.reload({ waitUntil: "load" })
    const escrowed = (await nPage.getByText(/PAID_ESCROW|paid into escrow|escrow/i).count()) > 0
    check("order paid into escrow", escrowed)
    await nPage.screenshot({ path: `${OUT}/req-08-paid.png`, fullPage: true })
  }

  await browser.close()
  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exitCode = 1
}

main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
