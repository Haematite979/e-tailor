/**
 * Dev/cron runner for the order sweeps (Step 10).
 *
 * Calls the guarded endpoint with the locally-configured secret — the
 * same command a server cron entry would run:
 *
 *   bun scripts/run-sweeps.ts [baseUrl]
 *
 * Requires CRON_SECRET in .env (generate: openssl rand -hex 32).
 * Bun auto-loads .env.
 */
export {}

const base = process.argv[2] ?? "http://localhost:3000"
const secret = process.env.CRON_SECRET

if (!secret) {
  console.error("CRON_SECRET is not set — add it to .env (openssl rand -hex 32) and restart the dev server.")
  process.exit(1)
}

const res = await fetch(`${base}/api/cron/order-sweeps`, {
  method: "POST",
  headers: { Authorization: `Bearer ${secret}` },
})

console.log(`HTTP ${res.status}`)
try {
  console.log(JSON.stringify(await res.json(), null, 2))
} catch {
  console.log(await res.text())
}
process.exit(res.ok ? 0 : 1)
