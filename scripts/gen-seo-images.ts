/**
 * Step 16 (D-089): generates the static SEO image assets from brand
 * tokens — public/og-default.png (1200×630 social card) and
 * src/app/apple-icon.png (180×180). Run: bun scripts/gen-seo-images.ts
 *
 * The SVG sources are inline here so the whole brand asset story lives
 * in one place; sharp rasterises them. Text in SVG uses font-family
 * lists with generic fallbacks — librsvg picks whatever is installed;
 * geometry is laid out for the worst case (metrics drift is fine on a
 * marketing card).
 */
import { writeFile } from "node:fs/promises"

import sharp from "sharp"

const OG_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <rect width="1200" height="630" fill="#faf8f5"/>
  <rect x="24" y="24" width="1152" height="582" rx="28" fill="none"
        stroke="#e6e0d6" stroke-width="3"/>
  <rect x="46" y="46" width="1108" height="538" rx="20" fill="none"
        stroke="#8a3b2e" stroke-width="4" stroke-dasharray="14 11" stroke-linecap="round"/>
  <!-- wordmark -->
  <text x="100" y="300" font-family="Georgia, 'Times New Roman', serif"
        font-size="128" font-weight="700" fill="#1c1a17">E&#8209;Tailor</text>
  <text x="104" y="382" font-family="Helvetica, Arial, sans-serif"
        font-size="44" fill="#6b655c">Trusted tailors, made to measure.</text>
  <!-- thread + needle motif -->
  <path d="M 104 470 C 260 470 300 430 460 430 S 700 470 860 430 1000 470 1096 430"
        fill="none" stroke="#8a3b2e" stroke-width="6" stroke-linecap="round"
        stroke-dasharray="1 18"/>
  <g transform="translate(1060,398) rotate(35)">
    <line x1="0" y1="0" x2="70" y2="0" stroke="#1c1a17" stroke-width="7" stroke-linecap="round"/>
    <ellipse cx="70" cy="0" rx="6" ry="11" fill="none" stroke="#1c1a17" stroke-width="6"/>
  </g>
  <!-- footer chips -->
  <g font-family="Helvetica, Arial, sans-serif" font-size="30" fill="#6b655c">
    <text x="100" y="545">Verified tailors</text>
    <text x="360" y="545">Escrow-protected payments</text>
    <text x="790" y="545">Nigeria</text>
  </g>
</svg>`

const APPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#8a3b2e"/>
  <rect x="8" y="8" width="48" height="48" rx="10" fill="none"
        stroke="#f3efe9" stroke-width="2.5" stroke-dasharray="6 5" stroke-linecap="round"/>
  <g stroke="#f3efe9" stroke-width="4" stroke-linecap="round">
    <line x1="22" y1="46" x2="46" y2="18"/>
    <line x1="22" y1="18" x2="46" y2="46"/>
  </g>
  <circle cx="34" cy="32" r="3.4" fill="#8a3b2e" stroke="#f3efe9" stroke-width="2.5"/>
  <circle cx="19" cy="50" r="5.5" fill="none" stroke="#f3efe9" stroke-width="4"/>
  <circle cx="19" cy="14" r="5.5" fill="none" stroke="#f3efe9" stroke-width="4"/>
</svg>`

const ogPng = await sharp(Buffer.from(OG_SVG)).png().toBuffer()
await writeFile("public/og-default.png", ogPng)

const applePng = await sharp(Buffer.from(APPLE_SVG)).resize(180, 180).png().toBuffer()
await writeFile("src/app/apple-icon.png", applePng)

console.log("wrote public/og-default.png and src/app/apple-icon.png")
