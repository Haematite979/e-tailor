/**
 * Step 16 — generate static brand/SEO assets from the Logo component's
 * needle-and-thread mark:
 *   src/app/apple-icon.png   (180×180, dark tile + accent mark)
 *   src/app/favicon.ico      (ICO container with 48/32/16 PNG payloads)
 *   public/og-default.png    (1200×630 Open Graph card)
 *
 * Run: node scripts/gen-seo-assets.mjs
 */
import sharp from "sharp"
import { writeFileSync } from "node:fs"

const ACCENT = "#1ed760"
const ACCENT_DEEP = "#1db954"
const DARK = "#121212"
const DARK_2 = "#1a1a1a"
const TEXT_MUTED = "#a3a3a3"

/* The mark exactly as drawn in src/components/logo.tsx (viewBox 0 0 32 32),
   stroke="currentColor" resolved to the given colour. */
const markPath = (color) => `
  <g stroke="${color}" fill="none">
    <path d="M6 26 L22 10" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M20 8 L24 12" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M6 26 c 0 0 -2 -1.5 -1.5 -3.5 c 0.5 -2 3 -2 3.5 -4 c 0.5 -2 -2 -3 -1.5 -5 c 0.5 -2 4 -2.5 4 -5"
          stroke-width="1.8" stroke-linecap="round" opacity="0.7"/>
    <circle cx="23" cy="9" r="1.6" fill="${color}" stroke="none"/>
  </g>`

/* ---------------- apple-icon.png : 180×180 rounded dark tile --------- */
const appleSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="0 0 180 180">
  <rect width="180" height="180" rx="40" fill="${DARK}"/>
  <rect x="6" y="6" width="168" height="168" rx="36" fill="none" stroke="${ACCENT}" stroke-opacity="0.25" stroke-width="2" stroke-dasharray="3 6"/>
  <svg x="54" y="54" width="72" height="72" viewBox="0 0 32 32">${markPath(ACCENT)}</svg>
</svg>`

/* ---------------- favicon sources : flat mark, no tile --------------- */
const faviconSvg = (px) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 32 32">
     <rect width="32" height="32" rx="7" fill="${DARK}"/>
     <g transform="translate(2.4,2.4) scale(0.85)">${markPath(ACCENT)}</g>
   </svg>`

/* ---------------- OG default : 1200×630 card ------------------------- */
const ogSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#181818"/>
      <stop offset="1" stop-color="${DARK}"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>

  <!-- stitch diagonals (low opacity, reduced-motion-safe static art) -->
  <g stroke="${ACCENT}" stroke-opacity="0.08" stroke-width="2" stroke-dasharray="10 14">
    <line x1="-60" y1="630" x2="570" y2="0"/>
    <line x1="330" y1="630" x2="960" y2="0"/>
    <line x1="720" y1="630" x2="1230" y2="120"/>
  </g>

  <!-- big mark, top-left -->
  <svg x="96" y="120" width="150" height="150" viewBox="0 0 32 32">${markPath(ACCENT)}</svg>

  <!-- wordmark -->
  <text x="96" y="372" font-family="DejaVu Sans" font-weight="bold" font-size="92" fill="#ffffff">E-Tailor</text>
  <text x="96" y="436" font-family="DejaVu Sans" font-size="38" fill="${TEXT_MUTED}">Trusted tailors, made to measure</text>

  <!-- escrow chip -->
  <rect x="96" y="486" width="470" height="46" rx="23" fill="${DARK_2}" stroke="${ACCENT_DEEP}" stroke-opacity="0.6"/>
  <circle cx="126" cy="509" r="7" fill="${ACCENT}"/>
  <text x="146" y="521" font-family="DejaVu Sans" font-size="23" fill="${TEXT_MUTED}">Escrow-protected orders · Nigeria</text>
</svg>`

async function main() {
  /* apple-icon.png */
  await sharp(Buffer.from(appleSvg)).png().toFile("src/app/apple-icon.png")
  console.log("wrote src/app/apple-icon.png")

  /* og-default.png */
  await sharp(Buffer.from(ogSvg)).png().toFile("public/og-default.png")
  console.log("wrote public/og-default.png")

  /* favicon.ico — PNG payloads inside an ICO container (valid for every
     modern browser; avoids shipping a BMP encoder). */
  const sizes = [48, 32, 16]
  const pngs = []
  for (const px of sizes) {
    pngs.push(await sharp(Buffer.from(faviconSvg(px))).png().toBuffer())
  }
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(pngs.length, 4)
  const entries = []
  let offset = 6 + 16 * pngs.length
  pngs.forEach((buf, i) => {
    const e = Buffer.alloc(16)
    e.writeUInt8(sizes[i] === 256 ? 0 : sizes[i], 0)
    e.writeUInt8(sizes[i] === 256 ? 0 : sizes[i], 1)
    e.writeUInt8(0, 2) // palette
    e.writeUInt8(0, 3) // reserved
    e.writeUInt16LE(1, 4) // color planes
    e.writeUInt16LE(32, 6) // bits per pixel
    e.writeUInt32LE(buf.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += buf.length
    entries.push(e)
  })
  const ico = Buffer.concat([header, ...entries, ...pngs])
  writeFileSync("src/app/favicon.ico", ico)
  console.log("wrote src/app/favicon.ico")

  /* size sanity */
  const meta = await sharp("public/og-default.png").metadata()
  console.log("og-default:", meta.width, "x", meta.height)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
