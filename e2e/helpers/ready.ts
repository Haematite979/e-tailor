import type { Page } from "@playwright/test"

/**
 * Wait until the signed-in client shell has hydrated. The header's
 * notification bell opens an SSE subscription to /api/events as soon
 * as the React client mounts — a deterministic hydration signal on
 * authenticated pages (where networkidle never settles because the
 * SSE stream stays open).
 *
 * Anonymous pages (e.g. /signin) never open the stream — pass
 * `anonymous: true` to wait for the static shell instead.
 */
export async function awaitShellReady(page: Page, opts?: { anonymous?: boolean }): Promise<void> {
  if (opts?.anonymous) {
    await page.waitForLoadState("domcontentloaded")
    await page.waitForTimeout(400)
    return
  }
  const sse = page
    .waitForRequest((r) => r.url().includes("/api/events"), { timeout: 10_000 })
    .catch(() => {})
  // Give the page a beat regardless — the SSE wait below is the real
  // gate; this only softens very slow cold starts.
  await page.waitForTimeout(200)
  await sse
}
