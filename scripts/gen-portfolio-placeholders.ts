#!/usr/bin/env bun
/**
 * Generates warm, fabric-textured SVG placeholders for seeded portfolio
 * images. Deterministic, dependency-free, and works offline.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const OUT = "/home/z/my-project/public/img/portfolio"
mkdirSync(OUT, { recursive: true })

type Spec = { name: string; c1: string; c2: string; accent: string }

const SPECS: Spec[] = [
  { name: "ankara-dress", c1: "#8a3b2e", c2: "#c46a4a", accent: "#e8c07a" },
  { name: "iro-buba", c1: "#2f6f4e", c2: "#5d9c7c", accent: "#e8c07a" },
  { name: "suit", c1: "#2c3440", c2: "#4d5a6b", accent: "#b7791f" },
  { name: "senator", c1: "#4a4238", c2: "#7a6f5f", accent: "#d9b98a" },
  { name: "alteration", c1: "#1f5f8b", c2: "#4d87ad", accent: "#e8c07a" },
  { name: "bridal-gown", c1: "#b7a98f", c2: "#e4d9c2", accent: "#8a3b2e" },
  { name: "evening-gown", c1: "#5c2e3f", c2: "#96566b", accent: "#e8c07a" },
]

const svg = (s: Spec) => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600" role="img" aria-label="${s.name} fabric placeholder">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${s.c1}"/>
      <stop offset="1" stop-color="${s.c2}"/>
    </linearGradient>
    <pattern id="weave" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
      <rect width="14" height="14" fill="none"/>
      <line x1="0" y1="0" x2="0" y2="14" stroke="rgb(255 255 255 / 0.05)" stroke-width="6"/>
      <line x1="7" y1="0" x2="7" y2="14" stroke="rgb(0 0 0 / 0.05)" stroke-width="3"/>
    </pattern>
    <pattern id="threads" width="60" height="60" patternUnits="userSpaceOnUse">
      <path d="M0 30 Q 15 15 30 30 T 60 30" fill="none" stroke="${s.accent}" stroke-opacity="0.25" stroke-width="2"/>
      <path d="M0 45 Q 15 30 30 45 T 60 45" fill="none" stroke="${s.accent}" stroke-opacity="0.12" stroke-width="1.5"/>
    </pattern>
  </defs>
  <rect width="800" height="600" fill="url(#g)"/>
  <rect width="800" height="600" fill="url(#weave)"/>
  <rect width="800" height="600" fill="url(#threads)"/>
  <circle cx="640" cy="120" r="180" fill="${s.accent}" opacity="0.10"/>
  <path d="M0 520 Q 200 470 400 520 T 800 510 L 800 600 L 0 600 Z" fill="rgb(0 0 0 / 0.12)"/>
</svg>
`

for (const spec of SPECS) {
  const file = join(OUT, `${spec.name}.svg`)
  writeFileSync(file, svg(spec))
  console.log(`wrote ${file}`)
}
