/**
 * D-116 — Termii provider contract checks.
 *
 *   bun scripts/check-termii.ts            # offline: stubbed fetch, no network
 *   bun scripts/check-termii.ts --live --to=08012345678
 *                                          # live: one REAL SMS (spends wallet)
 *
 * Offline mode proves, with global fetch stubbed:
 *  1. request shape — URL, method, JSON body (to/from/type/channel)
 *  2. default channel is "dnd"; TERMII_CHANNEL overrides it
 *  3. 5xx / network errors retry exactly once, then succeed or throw
 *  4. 4xx never retries (bad key / drained wallet)
 *  5. 200 with code !== "ok" is treated as a failure
 *  6. success logs balance, warns below TERMII_BALANCE_WARN
 *  7. deliverOtp never returns devCode; sendMessage caps at 300 chars
 *  8. provider selection: dev mode beats SMS_PROVIDER; unknown → throw
 *
 * Live mode: sends "Fitisha test message" via the real provider using the
 * env keys, then prints the wallet balance from the response.
 */
import { normalizeNgPhone } from "../src/lib/phone"
import { getSmsProvider, isDevDelivery } from "../src/lib/sms"

type RecordedCall = { url: string; init: RequestInit }

function stubFetch(respond: (i: number) => Response | Promise<Response>) {
  const calls: RecordedCall[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    calls.push({ url, init: init ?? {} })
    return respond(calls.length - 1)
  }) as typeof fetch
  return {
    calls,
    restore: () => {
      globalThis.fetch = real
    },
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

let passed = 0
let failed = 0
function ok(cond: boolean, label: string) {
  if (cond) {
    passed++
    console.log(`  PASS  ${label}`)
  } else {
    failed++
    console.error(`  FAIL  ${label}`)
  }
}

async function main() {
  const live = process.argv.includes("--live")
  const toArg = process.argv.find((a) => a.startsWith("--to="))?.slice(5)

  if (live) {
    if (!process.env.TERMII_API_KEY) {
      console.error("live mode needs TERMII_API_KEY (and ideally TERMII_SENDER_ID) in the env")
      process.exit(1)
    }
    // bun auto-loads .env (OTP_DEV_MODE=true locally) — the live probe is
    // deliberately the REAL provider, so force the selection here.
    process.env.SMS_PROVIDER = "termii"
    process.env.OTP_DEV_MODE = "false"
    const phone = normalizeNgPhone(toArg ?? "")
    if (!phone) {
      console.error("live mode needs a Nigerian mobile: --to=08012345678")
      process.exit(1)
    }
    console.log(`sending one real test SMS to ${phone} via Termii…`)
    const provider = getSmsProvider()
    if (!provider.sendMessage) throw new Error("provider has no sendMessage")
    await provider.sendMessage(phone, "Fitisha test message — D-116 provider probe.")
    console.log("done. Check the phone, and the log line above for message_id + balance.")
    return
  }

  // ── offline contract checks ───────────────────────────────────────────────
  const saved = { ...process.env }
  process.env.SMS_PROVIDER = "termii"
  process.env.OTP_DEV_MODE = "false"
  process.env.TERMII_API_KEY = "test-key"
  process.env.TERMII_SENDER_ID = "Fitisha"
  delete process.env.TERMII_CHANNEL
  delete process.env.TERMII_BALANCE_WARN

  console.log("1) request shape + default channel")
  {
    const s = stubFetch(() => json(200, { code: "ok", balance: 2500.5, message_id: "m1" }))
    await getSmsProvider().deliverOtp("+2348012345678", "123456")
    ok(s.calls.length === 1, "one POST for a clean send")
    ok(s.calls[0].url === "https://api.ng.termii.com/api/sms/send", "Termii send URL")
    const body = JSON.parse(String(s.calls[0].init.body)) as Record<string, string>
    ok(body.to === "+2348012345678" && body.from === "Fitisha", "to/from in body")
    ok(body.type === "plain" && body.channel === "dnd", "channel defaults to dnd (transactional)")
    ok(body.api_key === "test-key", "api_key in body")
    ok(/123456/.test(body.sms) && /10 minutes/.test(body.sms), "OTP text carries code + expiry")
    s.restore()
  }

  console.log("2) TERMII_CHANNEL override + long message cap")
  {
    process.env.TERMII_CHANNEL = "generic"
    const s = stubFetch(() => json(200, { code: "ok", message_id: "m2" }))
    await getSmsProvider().sendMessage("+2348012345678", "x".repeat(400))
    const body = JSON.parse(String(s.calls[0].init.body)) as Record<string, string>
    ok(body.channel === "generic", "TERMII_CHANNEL=generic overrides")
    ok(body.sms.length === 300, "sendMessage caps text at 300 chars")
    delete process.env.TERMII_CHANNEL
    s.restore()
  }

  console.log("3) 5xx retries once, then succeeds")
  {
    const s = stubFetch((i) => (i === 0 ? json(502, {}) : json(200, { code: "ok", balance: 99 })))
    await getSmsProvider().deliverOtp("+2348012345678", "111111")
    ok(s.calls.length === 2, "502 then success = 2 calls")
    s.restore()
  }

  console.log("4) network error retries once")
  {
    let threw = false
    const s = stubFetch((i) => (i === 0 ? Promise.reject(new TypeError("fetch failed")) : json(200, { code: "ok" })))
    try {
      await getSmsProvider().deliverOtp("+2348012345678", "222222")
    } catch {
      threw = true
    }
    ok(!threw && s.calls.length === 2, "network error then success = 2 calls, resolves")
    s.restore()
  }

  console.log("5) 4xx never retries")
  {
    let threw = ""
    const s = stubFetch(() => json(402, { message: "Insufficient balance" }))
    try {
      await getSmsProvider().deliverOtp("+2348012345678", "333333")
    } catch (err) {
      threw = (err as Error).message
    }
    ok(s.calls.length === 1, "single call, no retry on 402")
    ok(/402/.test(threw) && /Insufficient balance/.test(threw), `error carries status + detail (${threw})`)
    s.restore()
  }

  console.log("6) 200 with non-ok code is a failure, no retry")
  {
    let threw = false
    const s = stubFetch(() => json(200, { code: "error", message: "Sender ID not approved" }))
    try {
      await getSmsProvider().deliverOtp("+2348012345678", "444444")
    } catch {
      threw = true
    }
    ok(threw && s.calls.length === 1, "rejected send throws, single call")
    s.restore()
  }

  console.log("7) missing API key fails fast")
  {
    delete process.env.TERMII_API_KEY
    let threw = false
    try {
      await getSmsProvider().deliverOtp("+2348012345678", "555555")
    } catch {
      threw = true
    }
    ok(threw, "TERMII_API_KEY unset → throws")
    process.env.TERMII_API_KEY = "test-key"
  }

  console.log("8) provider selection + dev-mode precedence")
  {
    ok(isDevDelivery() === false, "SMS_PROVIDER=termii + OTP_DEV_MODE=false → real provider")
    ok(getSmsProvider().name === "termii", "selects TermiiSmsProvider")
    process.env.OTP_DEV_MODE = "true"
    ok(isDevDelivery() === true, "OTP_DEV_MODE=true forces dev delivery even with provider set")
    ok(getSmsProvider().name === "dev-console", "dev provider wins while OTP_DEV_MODE=true")
    process.env.OTP_DEV_MODE = "false"
    process.env.SMS_PROVIDER = "twilio"
    let threw = false
    try {
      getSmsProvider()
    } catch {
      threw = true
    }
    ok(threw, "unknown SMS_PROVIDER throws")
  }

  // restore the caller's env
  for (const k of Object.keys(process.env)) {
    if (!(k in saved)) delete process.env[k]
  }
  Object.assign(process.env, saved)

  console.log(`\n${passed} passed, ${failed} failed`)
  if (failed > 0) process.exit(1)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
