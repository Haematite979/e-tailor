import { defineConfig } from "@playwright/test"

/**
 * Step 16 E2E + a11y + keyboard suite (spec Section 15).
 *
 * Runs against the PRODUCTION standalone build (`npm run build && npm
 * start`) — the dev-sim payment/payout routes are gated on missing keys,
 * not NODE_ENV, so the full order→payout chain runs in prod shape.
 * The server is managed externally (scripts + server.log), not by
 * Playwright, so a crashed run never orphans a `webServer`.
 *
 * global-setup signs each role in ONCE (the OTP endpoint rate-limits
 * 1/phone/60s) and saves storageState files that the specs reuse.
 * Browsers: chromium-1200 is pre-cached at ~/.cache/ms-playwright.
 */
export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.mjs",
  forbidOnly: !!process.env.CI,
  workers: 1, // serializes everything — DB-backed journeys, one at a time
  retries: 0,
  reporter: [["list"]],
  timeout: 120_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
    launchOptions: { args: ["--no-sandbox", "--disable-dev-shm-usage"] },
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
})
