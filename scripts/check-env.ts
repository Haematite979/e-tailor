/**
 * D-103 — environment contract drift guard.
 *
 *   bun scripts/check-env.ts
 *
 * The contract: every env var the CODE reads must be documented in BOTH
 * .env.example (dev) and .env.production.example (production), and every
 * var documented in a template must be either read by code or explicitly
 * acknowledged as unused-reserved (the allowlist below).
 *
 * When this fails: add the missing key to the template(s), or — if the
 * var is no longer read — delete it from the template(s). Do NOT silence
 * the check by growing the allowlist without a DECISIONS.md entry.
 */
import { promises as fs } from "node:fs"
import path from "node:path"

const ROOT = path.resolve(__dirname, "..")

/** Vars owned by frameworks/runtimes, never ours to document. */
const FRAMEWORK_VARS = new Set([
  "NODE_ENV", // Next.js
  "NEXT_RUNTIME", // Next.js instrumentation
  "CI", // CI runners / Playwright forbidOnly
  "PORT", // standalone server
  "HOSTNAME", // standalone server bind
  "TZ", // OS
])

/** Test-runner infrastructure vars — documented where they're used
 * (playwright.config.ts header), not app environment. */
const TEST_VARS = new Set([
  "E2E_BASE_URL", // playwright.config.ts + tests/e2e/global-setup.mjs
  "BASE_URL", // screenshot harnesses (scripts/screenshot-doodles*.ts) — target site override
])

/** Documented but deliberately not read (reserved) — each needs a reason. */
const RESERVED_UNUSED: Record<string, string> = {
  PAYSTACK_PUBLIC_KEY:
    "reserved for client-side checkout if ever needed (D-095 record; server-side initialize today)",
}

const SCAN_DIRS = ["src", "scripts", "tests", "deploy"]
const SCAN_EXTS = [".ts", ".tsx", ".mjs", ".js", ".sh"]

async function collectFiles(dir: string): Promise<string[]> {
  const out: string[] = []
  const abs = path.join(ROOT, dir)
  let entries: import("node:fs").Dirent[]
  try {
    entries = await fs.readdir(abs, { withFileTypes: true })
  } catch {
    return out // dir absent (e.g. deploy on old checkouts) — fine
  }
  for (const e of entries) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue
    const p = path.join(abs, e.name)
    if (e.isDirectory()) {
      out.push(...(await collectFiles(path.relative(ROOT, p))))
    } else if (SCAN_EXTS.includes(path.extname(e.name))) {
      out.push(p)
    }
  }
  return out
}

async function readVars(): Promise<Set<string>> {
  const vars = new Set<string>()
  const files = (
    await Promise.all(SCAN_DIRS.map((d) => collectFiles(d)))
  ).flat()
  // Direct reads: dotted `process` + `env` property access
  const direct = /process\.env\.([A-Z_][A-Z0-9_]*)/g
  // Dynamic accessors — helpers that index process.env[name]. When a
  // new one is introduced, its call pattern must be registered here or
  // its vars will silently fall out of the contract.
  const helpers = [
    /\bnumEnv\(\s*["']([A-Z_][A-Z0-9_]*)["']/g, // src/lib/performance.ts
  ]
  for (const f of files) {
    const src = await fs.readFile(f, "utf8")
    for (const re of [direct, ...helpers]) {
      let m: RegExpExecArray | null
      while ((m = re.exec(src))) vars.add(m[1])
    }
  }
  return vars
}

async function readTemplate(file: string): Promise<Map<string, boolean>> {
  // key → active (uncommented) or commented-only
  const map = new Map<string, boolean>()
  const text = await fs.readFile(path.join(ROOT, file), "utf8")
  for (const raw of text.split("\n")) {
    const line = raw.trim()
    if (!line) continue
    const commented = line.startsWith("#")
    const body = commented ? line.slice(1).trim() : line
    const m = /^(?:export\s+)?([A-Z_][A-Z0-9_]*)=/.exec(body)
    if (m) {
      const key = m[1]
      map.set(key, (map.get(key) ?? false) || !commented)
    }
  }
  return map
}

async function main() {
  const [codeVars, devTpl, prodTpl] = await Promise.all([
    readVars(),
    readTemplate(".env.example"),
    readTemplate(".env.production.example"),
  ])

  let failures = 0
  const fail = (msg: string) => {
    failures++
    console.error(`  FAIL ${msg}`)
  }
  const ok = (msg: string) => console.log(`  ok   ${msg}`)

  console.log(`code reads ${codeVars.size} env vars; templates: dev=${devTpl.size} prod=${prodTpl.size}\n`)

  // Rule 1: every code-read var is documented in both templates.
  for (const v of [...codeVars].sort()) {
    if (FRAMEWORK_VARS.has(v) || TEST_VARS.has(v)) continue
    const inDev = devTpl.has(v)
    const inProd = prodTpl.has(v)
    if (inDev && inProd) {
      ok(`${v} documented in both templates`)
    } else {
      fail(
        `${v} read in code but missing from ${!inDev && !inProd ? "BOTH templates" : !inDev ? ".env.example" : ".env.production.example"}`,
      )
    }
  }

  // Rule 2: every template var is read in code or explicitly reserved.
  for (const [tplName, tpl] of [
    [".env.example", devTpl],
    [".env.production.example", prodTpl],
  ] as const) {
    for (const v of [...tpl.keys()].sort()) {
      if (codeVars.has(v)) continue
      if (v in RESERVED_UNUSED) {
        ok(`${v} reserved-unused in ${tplName} — ${RESERVED_UNUSED[v]}`)
      } else {
        fail(`${v} documented in ${tplName} but read nowhere — delete it or add a reserved-allowlist entry with a reason`)
      }
    }
  }

  console.log()
  if (failures > 0) {
    console.error(`check-env: ${failures} CONTRACT DRIFT(S)`)
    process.exit(1)
  }
  console.log("check-env: contract holds — no drift")
}

main().catch((err) => {
  console.error("check-env: crashed:", (err as Error).message)
  process.exit(1)
})
