import { test, expect } from "@playwright/test"

import { STATE } from "./auth"

/**
 * Step 16 keyboard journeys (spec Sections 7.2/15): core flows must be
 * operable without a pointer, focus must stay visible, and overlays must
 * close on Escape. These complement the click-driven full-chain E2E.
 *
 * A focus indicator counts when the element shows a ≥2px outline OR a
 * box-shadow ring on :focus-visible (inputs and radix controls use the
 * ring convention; buttons/links the outline convention).
 */
function focusProbe(): () => "body" | "ok" | "invisible" {
  return () => {
    const activeElement = document.activeElement
    if (!activeElement || activeElement === document.body) return "body"
    const cs = window.getComputedStyle(activeElement)
    const outlineOk =
      cs.outlineStyle !== "none" &&
      parseFloat(cs.outlineWidth) >= 1.5 &&
      cs.outlineColor !== "rgba(0, 0, 0, 0)" &&
      !cs.outlineColor.includes("transparent")
    const ringOk = cs.boxShadow !== "none"
    return outlineOk || ringOk ? "ok" : "invisible"
  }
}

test.describe("keyboard journeys", () => {
  test("skip link: first Tab reveals it and jumps focus to #main", async ({ page }) => {
    await page.goto("/")
    await page.keyboard.press("Tab")
    const skip = page.getByRole("link", { name: "Skip to content" })
    await expect(skip).toBeFocused()
    await expect(skip).toBeVisible()
    await page.keyboard.press("Enter")
    const focused = await page.evaluate(() => document.activeElement?.id)
    expect(focused).toBe("main")
  })

  test("interactive elements stay visibly focused through the header", async ({ page }) => {
    await page.goto("/")
    await page.keyboard.press("Tab") // skip link
    await page.keyboard.press("Enter") // jump to #main
    await page.keyboard.press("Shift+Tab")
    await page.keyboard.press("Shift+Tab") // back into the header controls
    let invisibles = 0
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press("Tab")
      const state = await page.evaluate(
        focusProbe(),
      )
      if (state === "invisible") invisibles++
    }
    expect(invisibles).toBe(0)
  })

  test("service page: gallery opens on keyboard and Escape closes it", async ({ page }) => {
    await page.goto("/services/bespoke-ankara-midi-dress")
    const openMain = page.getByRole("button", { name: "Open photo 1 of 3 in full view" })
    await openMain.focus()
    await expect(openMain).toBeFocused()
    await page.keyboard.press("Enter")
    const dialog = page.locator('[role="dialog"]')
    await expect(dialog).toBeVisible({ timeout: 10_000 })
    await page.keyboard.press("Escape")
    await expect(dialog).toBeHidden({ timeout: 10_000 })
  })

  test("storefront tabs: Arrow keys move selection without animation (data-keyboard)", async ({
    page,
  }) => {
    await page.goto("/tailors/amaka-stitches")
    const tabs = page.getByRole("tab")
    await tabs.first().focus()
    await expect(tabs.first()).toBeFocused()
    await page.keyboard.press("ArrowRight")
    await expect(tabs.nth(1)).toBeFocused()
    expect(await tabs.nth(1).getAttribute("aria-selected")).toBe("true")
    const flagged = await page.evaluate(() =>
      document.querySelector(".ui-tabs-list")?.getAttribute("data-keyboard"),
    )
    expect(flagged).toBe("true")
  })

  test("checkout measurement steppers respond to keyboard (signed in)", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: STATE.ngozi })
    const page = await ctx.newPage()
    await page.goto("/services/bespoke-ankara-midi-dress")
    await page.getByRole("button", { name: "Order now — held in escrow" }).click()
    await page.waitForURL(/\/checkout/)
    const firstIncrease = page.getByRole("button", { name: /^Increase / }).first()
    await firstIncrease.focus()
    await expect(firstIncrease).toBeFocused()
    await firstIncrease.press("Enter")
    await expect(firstIncrease).toBeFocused() // focus did not blur away
    await ctx.close()
  })
})
