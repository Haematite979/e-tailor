/**
 * Dev/cron runner for the background sweeps (Steps 10/13).
 *
 * Calls the guarded endpoints with the locally-configured secret — the
 * same command a server cron entry would run:
 *
 *   bun scripts/run-sweeps.ts [baseUrl]        # both sweeps
 *   bun scripts/run-sweeps.ts [baseUrl] orders # order sweeps only
 *   bun scripts/run-sweeps.ts [baseUrl] payout # payout sweep only
 *
 * Requires CRON_SECRET in .env (generate: openssl rand -hex 32).
 * Bun auto-loads .env.
 */
const base = process.argv[2] ?? "http://localhost:3000"
const which = process.argv[3] ?? "all"
const secret = process.env.CRON_SECRET

if (!secret) {
  console.error("CRON_SECRET is not set — add it to .env (openssl rand -hex 32) and restart the dev server.")
  process.exit(1)
}

const routes: { name: string; path: string }[] = []
if (which === "all" || which === "orders") routes.push({ name: "order sweeps", path: "/api/cron/order-sweeps" })
if (which === "all" || which === "payout") routes.push({ name: "payout sweep", path: "/api/cron/payout-sweep" })
if (routes.length === 0) {
  console.error(`Unknown sweep "${which}" — use all | orders | payout.`)
  process.exit(1)
}

let failed = false
for (const route of routes) {
  console.log(`\n=== ${route.name} (${route.path}) ===`)
  try {
    const res = await fetch(`${base}${route.path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
    })
    console.log(`HTTP ${res.status}`)
    try {
      console.log(JSON.stringify(await res.json(), null, 2))
    } catch {
      console.log(await res.text())
    }
    if (!res.ok) failed = true
  } catch (err) {
    console.error(err)
    failed = true
  }
}
process.exit(failed ? 1 : 0)

// Top-level await needs a module context (tsc TS1375) — the old runner
// carried the same empty export.
export {}
