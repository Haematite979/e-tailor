/**
 * Step 9 bank-list verification (flagged in DECISIONS.md D-025):
 * compare the static Nigerian bank list (src/lib/banks.ts, shipped with
 * Step 5) against Paystack's live /bank endpoint.
 *
 * Requires PAYSTACK_SECRET_KEY. Run: bun scripts/verify-banks.ts
 * - code not at Paystack → INVALID (would break transfer-recipient creation)
 * - code present, name drifted → INFO (display label only; keep ours or
 *   adopt theirs, decide per case)
 * - banks Paystack has that we don't → INFO (add when payouts land, or
 *   users can't select them)
 */
import { NG_BANKS } from "../src/lib/banks"

const SECRET = process.env.PAYSTACK_SECRET_KEY

async function main() {
  if (!SECRET) {
    console.log("PAYSTACK_SECRET_KEY not set — nothing to verify (dev simulator mode).")
    console.log("Set it in .env and re-run: bun scripts/verify-banks.ts")
    return
  }

  const res = await fetch("https://api.paystack.co/bank?currency=NGN", {
    headers: { Authorization: `Bearer ${SECRET}` },
  })
  if (!res.ok) throw new Error(`Paystack /bank failed: ${res.status}`)
  const json = (await res.json()) as {
    status: boolean
    data?: { name: string; slug: string; code: string; active: boolean }[]
  }
  const live = new Map((json.data ?? []).map((b) => [b.code, b]))

  let invalid = 0
  let drifted = 0
  for (const ours of NG_BANKS) {
    const theirs = live.get(ours.code)
    if (!theirs) {
      invalid++
      console.log(`INVALID  ${ours.code} ${ours.name} — no Paystack bank with this code`)
    } else if (normalize(theirs.name) !== normalize(ours.name)) {
      drifted++
      console.log(`DRIFT   ${ours.code} ours="${ours.name}" paystack="${theirs.name}"${theirs.active ? "" : " (inactive)"}`)
    } else {
      console.log(`OK       ${ours.code} ${ours.name}`)
    }
  }

  const oursCodes = new Set(NG_BANKS.map((b) => b.code))
  const missing = [...live.values()].filter((b) => b.active && !oursCodes.has(b.code))
  for (const b of missing) console.log(`MISSING  ${b.code} ${b.name} — at Paystack, not in our list`)

  console.log(
    `\n${NG_BANKS.length} checked: ${NG_BANKS.length - invalid - drifted} exact, ${drifted} name drift, ${invalid} invalid; ${missing.length} missing on our side`,
  )
  if (invalid > 0) process.exitCode = 1
}

function normalize(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "")
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
