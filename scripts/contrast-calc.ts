/* Contrast calculator — pick light-mode token values that pass WCAG AA
 * (4.5:1) as TEXT on: white, page bg, and their own /10 tint. */
function srgbToLin(c: number): number {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}
function lum(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return 0.2126 * srgbToLin(r) + 0.7152 * srgbToLin(g) + 0.0722 * srgbToLin(b)
}
function contrast(fg: string, bg: string): number {
  const l1 = Math.max(lum(fg), lum(bg))
  const l2 = Math.min(lum(fg), lum(bg))
  return (l1 + 0.05) / (l2 + 0.05)
}
function tint(hex: string, pct: number, base: string): string {
  // pct% of `hex` mixed into (100-pct)% of `base` — matches Tailwind's /10 alpha over base
  const mix = (a: number, b: number) => Math.round((a * pct) / 100 + (b * (100 - pct)) / 100)
  const r = mix(parseInt(hex.slice(1, 3), 16), parseInt(base.slice(1, 3), 16))
  const g = mix(parseInt(hex.slice(3, 5), 16), parseInt(base.slice(3, 5), 16))
  const b = mix(parseInt(hex.slice(5, 7), 16), parseInt(base.slice(5, 7), 16))
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("")}`
}

const WHITE = "#ffffff"
const BG = "#f6f7f6"

const checks: [string, string][] = [
  ["accent-text #148a08 (current)", "#148a08"],
  ["success #1a7f37 (current)", "#1a7f37"],
  ["danger #dc2626 (current)", "#dc2626"],
  ["warning #a16207 (current)", "#a16207"],
  ["info #0b57d0 (current)", "#0b57d0"],
  ["muted #6a6a6a (current)", "#6a6a6a"],
  // candidates
  ["accent-text candidate #0d6b0b", "#0d6b0b"],
  ["accent-text candidate #0c6609", "#0c6609"],
  ["success candidate #15702f", "#15702f"],
  ["success candidate #146b2d", "#146b2d"],
  ["danger candidate #c1170f", "#c1170f"],
  ["danger candidate #b91c1c", "#b91c1c"],
  ["warning candidate #8a5306", "#8a5306"],
  ["info candidate #0b4fd0", "#0b4fd0"],
  ["muted candidate #5f5f5f", "#5f5f5f"],
  ["muted candidate #626262", "#626262"],
]

const tintSources: Record<string, string> = {
  "accent-text #148a08 (current)": "#1db954",
  "success #1a7f37 (current)": "#1a7f37",
  "danger #dc2626 (current)": "#dc2626",
  "warning #a16207 (current)": "#a16207",
  "info #0b57d0 (current)": "#0b57d0",
  "accent-text candidate #0d6b0b": "#1db954",
  "accent-text candidate #0c6609": "#1db954",
  "success candidate #15702f": "#15702f",
  "success candidate #146b2d": "#146b2d",
  "danger candidate #c1170f": "#c1170f",
  "danger candidate #b91c1c": "#b91c1c",
  "warning candidate #8a5306": "#8a5306",
  "info candidate #0b4fd0": "#0b4fd0",
}

console.log(
  `${"token".padEnd(36)} ${"on white".padStart(9)} ${"on bg".padStart(7)} ${"on own /10 (white)".padStart(17)} ${"on own /10 (bg)".padStart(15)}`,
)
for (const [name, hex] of checks) {
  const src = tintSources[name] ?? hex
  const t1 = tint(src, 10, WHITE)
  const t2 = tint(src, 10, BG)
  console.log(
    `${name.padEnd(36)} ${contrast(hex, WHITE).toFixed(2).padStart(9)} ${contrast(hex, BG).toFixed(2).padStart(7)} ${contrast(hex, t1).toFixed(2).padStart(17)} ${contrast(hex, t2).toFixed(2).padStart(15)}`,
  )
}

// White text on the candidate bgs (button semantics)
console.log("\nwhite text on solid candidates:")
for (const [name, hex] of [
  ["success #15702f", "#15702f"],
  ["danger #c1170f", "#c1170f"],
  ["danger #b91c1c", "#b91c1c"],
  ["warning #8a5306", "#8a5306"],
] as [string, string][]) {
  console.log(`  ${name}: ${contrast("#ffffff", hex).toFixed(2)}`)
}
