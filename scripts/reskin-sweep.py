/**
 * D-056 re-skin sweep (one-shot migration script).
 *
 * The old theme mapped the shadcn `accent` slot to surface-2 (a gray), while
 * most call sites used `*-accent` utilities as the BRAND color. The new theme
 * maps `accent` to the brand green. This script rewrites the two conventions
 * that must NOT become brand-colored:
 *
 *  1. hover/focus/highlight `bg-accent`        -> `bg-surface-hover`
 *  2. hover/focus/highlight `text-accent-foreground` -> `text-foreground`
 *  3. brand-colored TEXT `text-accent`         -> `text-accent-text`
 *     (AA-compliant darker green in light mode; #1db954 on white is 2.9:1)
 *
 * Guards (lookaheads) keep selection states intact:
 *  - `data-[state=on]:bg-accent`        (toggle ON)      untouched
 *  - `...:bg-accent/50`, `/5`, `/30`    (tints)          untouched
 *  - `hoverfine:border-accent/40`       (border tint)    untouched
 *  - `bg-accent-strong`                                  untouched
 *  - bare `bg-accent`                   (brand fills)    untouched
 */
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs"
import { join } from "node:path"

const ROOT = "src"
const TS_RE = /\.(tsx|ts)$/

// State prefixes that mark hover/focus/highlight conventions.
const STATES = [
  "hover",
  "hoverfine",
  "focus",
  "focus-visible",
  "data-\\[state=open\\]",
  "data-\\[selected=true\\]",
  "data-\\[active=true\\]",
]
// Compound forms seen in the wild: data-[state=open]:hover, data-[active=true]:focus
const STATE_ALT = [
  ...STATES,
  ...STATES.map((s) => `${s}:(?:hover|focus|focus-visible)`),
].join("|")

const RULES = [
  // 1. hover/focus bg-accent -> bg-surface-hover (not tints, not -strong)
  new RegExp(`(${STATE_ALT}):bg-accent(?![\\w/-])`, "g"),
  // 2. hover/focus text-accent-foreground -> text-foreground
  new RegExp(`(${STATE_ALT}):text-accent-foreground(?![\\w/-])`, "g"),
]
// 3. any remaining text-accent (incl. group-hover: prefixed) -> text-accent-text
const TEXT_RULE = /text-accent(?![\w-])/g

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (TS_RE.test(p)) out.push(p)
  }
  return out
}

let filesChanged = 0
let totalSubs = 0

for (const file of walk(ROOT)) {
  const src = readFileSync(file, "utf8")
  let out = src
  let subs = 0

  for (const rule of RULES) {
    out = out.replace(rule, (m, state) => {
      subs++
      const prop = m.includes("text-accent-foreground") ? "text-foreground" : "bg-surface-hover"
      return `${state}:${prop}`
    })
  }
  out = out.replace(TEXT_RULE, () => {
    subs++
    return "text-accent-text"
  })

  if (out !== src) {
    writeFileSync(file, out)
    filesChanged++
    totalSubs += subs
    console.log(`${file}: ${subs} substitution(s)`)
  }
}

console.log(`\nDone: ${filesChanged} files, ${totalSubs} substitutions`)
