import { test as setup } from "@playwright/test"

import { PERSONAS, signInWithOtp } from "./helpers/auth"

/**
 * Setup project (Step 16, D-093): sign the three personas in once
 * through the real OTP flow and persist their storage states. Specs
 * then start authenticated without burning OTP rate limits (the API
 * allows 5 codes/hour/phone).
 */
setup("authenticate personas", async ({ browser }) => {
  for (const name of ["ngozi", "amaka", "admin"] as const) {
    const context = await browser.newContext()
    const page = await context.newPage()
    await signInWithOtp(page, PERSONAS[name].phone)
    await context.storageState({ path: `e2e/.auth/${name}.json` })
    await context.close()
  }
})
