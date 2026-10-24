/**
 * Fitisha doodles — African-textile background doodads (D-109).
 *
 * Style reference: the user's seamless ethnic-pattern screenshot —
 * geometric band motifs (zigzags, concentric diamonds, dot chains,
 * triangle rows, waves, rings) hand-drawn in marigold on dark. Every
 * stroke uses --doodle: #f79220, the EXACT colour extracted from that
 * reference (core-stroke average) — declared once in globals.css so the
 * whole system is on one token (same value in dark mode by design).
 *
 * Design rules:
 * - Decorative only: aria-hidden, pointer-events-none; the composites
 *   are absolute-positioned and parents opt into `relative
 *   overflow-hidden`.
 * - "Strategic" placement: full-height pattern bands hugging the page
 *   EDGES at whisper opacity (0.10–0.14), a few single motifs scattered
 *   in hero corners (0.25–0.4), one strip above the footer rule. Never
 *   behind body text.
 * - Wobble in the paths (irregular beziers, rounded caps) keeps the
 *   hand-drawn feel of the reference.
 */

type DoodleProps = { className?: string }

const S = { stroke: "var(--doodle)", fill: "none" } as const

/* ------------------------------------------------------------------ */
/* Single motifs (scattered accents)                                   */
/* ------------------------------------------------------------------ */

/** Concentric diamonds with a centre dot — the reference's signature tile. */
export function MotifDiamond({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" className={className}>
      <path d="M24 4 L44 24 L24 44 L4 24 Z" {...S} strokeWidth="2.6" strokeLinejoin="round" />
      <path d="M24 12 L36 24 L24 36 L12 24 Z" {...S} strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="24" cy="24" r="2.6" fill="var(--doodle)" />
    </svg>
  )
}

/** Chevron zigzag row. */
export function MotifZigzag({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 96 28" fill="none" aria-hidden="true" className={className}>
      <path
        d="M3 22 L14 8 L25 22 L36 8 L47 22 L58 8 L69 22 L80 8 L91 22"
        {...S}
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Column of hand-drawn dots. */
export function MotifDotChain({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 12 96" fill="none" aria-hidden="true" className={className}>
      {[8, 26, 44, 62, 80].map((cy) => (
        <circle key={cy} cx="6" cy={cy} r="3.2" fill="var(--doodle)" />
      ))}
    </svg>
  )
}

/** Alternating up/down triangle row. */
export function MotifTriangles({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 104 30" fill="none" aria-hidden="true" className={className}>
      <path d="M4 26 L16 6 L28 26 Z" {...S} strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M30 6 L42 26 L54 6 Z" {...S} strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M58 26 L70 6 L82 26 Z" {...S} strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M84 6 L96 26 L104 12" {...S} strokeWidth="2.4" strokeLinejoin="round" />
    </svg>
  )
}

/** Double wave with a dot chain between (reference band motif). */
export function MotifWave({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 110 30" fill="none" aria-hidden="true" className={className}>
      <path d="M3 8 C 14 2, 24 14, 36 8 C 48 2, 58 14, 70 8 C 82 2, 92 14, 106 7" {...S} strokeWidth="2.6" strokeLinecap="round" />
      <path d="M3 22 C 14 16, 24 28, 36 22 C 48 16, 58 28, 70 22 C 82 16, 92 28, 106 21" {...S} strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="24" cy="15" r="2.2" fill="var(--doodle)" />
      <circle cx="55" cy="15" r="2.2" fill="var(--doodle)" />
      <circle cx="86" cy="15" r="2.2" fill="var(--doodle)" />
    </svg>
  )
}

/** Dotted ring (circle outline + centre dot). */
export function MotifRing({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 34 34" fill="none" aria-hidden="true" className={className}>
      <circle cx="17" cy="17" r="13" {...S} strokeWidth="2.6" />
      <circle cx="17" cy="17" r="2.6" fill="var(--doodle)" />
    </svg>
  )
}

/** Four-point sparkle, doodle-coloured. */
export function SparkleDoodle({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className={className}>
      <path
        d="M14 2 C 15 9, 18 12, 26 14 C 18 16, 15 19, 14 26 C 13 19, 10 16, 2 14 C 10 12, 13 9, 14 2 Z"
        {...S}
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/* ------------------------------------------------------------------ */
/* Band composites — the reference's vertical columns                  */
/* ------------------------------------------------------------------ */

/**
 * Full-height ethnic band: stacked motif rows (diamonds / zigzags /
 * waves / triangles / rings / dots) separated by stitch rules. Hug the
 * page edges at low opacity — dense pattern, whisper presence.
 */
export function EthnicBand({ className, flip = false }: DoodleProps & { flip?: boolean }) {
  return (
    <svg
      viewBox="0 0 96 640"
      fill="none"
      aria-hidden="true"
      className={className}
      style={flip ? { transform: "scaleX(-1)" } : undefined}
    >
      {/* diamond tile x2 */}
      <path d="M48 34 L74 60 L48 86 L22 60 Z" {...S} strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M48 46 L62 60 L48 74 L34 60 Z" {...S} strokeWidth="2" strokeLinejoin="round" />
      <circle cx="48" cy="60" r="2.4" fill="var(--doodle)" />
      <path d="M48 106 L74 132 L48 158 L22 132 Z" {...S} strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M48 118 L62 132 L48 146 L34 132 Z" {...S} strokeWidth="2" strokeLinejoin="round" />
      <circle cx="48" cy="132" r="2.4" fill="var(--doodle)" />
      {/* rule + zigzag */}
      <path d="M16 186 H80" {...S} strokeWidth="1.8" strokeDasharray="6 6" strokeLinecap="round" />
      <path d="M14 212 L26 198 L38 212 L50 198 L62 212 L74 198 L86 212" {...S} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M14 238 L26 224 L38 238 L50 224 L62 238 L74 224 L86 238" {...S} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      {/* rule + wave + dots */}
      <path d="M16 268 H80" {...S} strokeWidth="1.8" strokeDasharray="6 6" strokeLinecap="round" />
      <path d="M14 290 C 24 282, 34 298, 48 290 C 62 282, 72 298, 82 290" {...S} strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="31" cy="304" r="2.6" fill="var(--doodle)" />
      <circle cx="48" cy="310" r="2.6" fill="var(--doodle)" />
      <circle cx="65" cy="304" r="2.6" fill="var(--doodle)" />
      {/* rule + triangles */}
      <path d="M16 330 H80" {...S} strokeWidth="1.8" strokeDasharray="6 6" strokeLinecap="round" />
      <path d="M22 386 L36 358 L50 386 Z" {...S} strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M50 358 L64 386 L78 358 Z" {...S} strokeWidth="2.4" strokeLinejoin="round" />
      {/* rule + rings */}
      <path d="M16 412 H80" {...S} strokeWidth="1.8" strokeDasharray="6 6" strokeLinecap="round" />
      <circle cx="48" cy="442" r="14" {...S} strokeWidth="2.4" />
      <circle cx="48" cy="442" r="2.6" fill="var(--doodle)" />
      <circle cx="48" cy="482" r="14" {...S} strokeWidth="2.4" />
      <circle cx="48" cy="482" r="2.6" fill="var(--doodle)" />
      {/* rule + X column + dot */}
      <path d="M16 512 H80" {...S} strokeWidth="1.8" strokeDasharray="6 6" strokeLinecap="round" />
      <path d="M36 534 L60 558 M60 534 L36 558" {...S} strokeWidth="2.6" strokeLinecap="round" />
      <path d="M36 570 L60 594 M60 570 L36 594" {...S} strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="48" cy="620" r="3" fill="var(--doodle)" />
    </svg>
  )
}

/**
 * Horizontal ethnic strip — a single repeating row of alternating
 * motifs, for full-width seams (footer rule, section joins).
 */
export function EthnicStrip({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 520 34" fill="none" aria-hidden="true" className={className} preserveAspectRatio="xMidYMid meet">
      <path d="M6 24 L16 10 L26 24 Z" {...S} strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M30 10 L40 24 L50 10 Z" {...S} strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="62" cy="17" r="4.4" {...S} strokeWidth="2.2" />
      <circle cx="62" cy="17" r="1.4" fill="var(--doodle)" />
      <path d="M74 24 L82 12 L90 24 L98 12 L106 24 L114 12 L122 24" {...S} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M130 24 L140 10 L150 24 L160 10 L170 24 Z" {...S} strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="182" cy="17" r="4.4" {...S} strokeWidth="2.2" />
      <circle cx="182" cy="17" r="1.4" fill="var(--doodle)" />
      <path d="M194 22 C 202 12, 212 22, 220 15 C 228 8, 238 20, 246 14" {...S} strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="258" cy="17" r="2" fill="var(--doodle)" />
      <path d="M266 17 L286 17 M276 7 L276 27" {...S} strokeWidth="2.2" strokeLinecap="round" />
      <path d="M294 24 L304 10 L314 24 Z" {...S} strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M318 10 L328 24 L338 10 Z" {...S} strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="350" cy="17" r="4.4" {...S} strokeWidth="2.2" />
      <circle cx="350" cy="17" r="1.4" fill="var(--doodle)" />
      <path d="M362 24 L370 12 L378 24 L386 12 L394 24 L402 12 L410 24" {...S} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M418 24 L428 10 L438 24 L448 10 L458 24 Z" {...S} strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="470" cy="17" r="4.4" {...S} strokeWidth="2.2" />
      <circle cx="470" cy="17" r="1.4" fill="var(--doodle)" />
      <path d="M482 22 C 490 12, 498 22, 506 15 C 510 11, 514 14, 516 13" {...S} strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  )
}

/* ------------------------------------------------------------------ */
/* Page composites                                                     */
/* ------------------------------------------------------------------ */

/** Hero background: edge bands + a light scatter of single motifs. */
export function HeroDoodles() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <EthnicBand className="absolute -left-6 top-0 hidden h-full opacity-[0.13] lg:block" />
      <EthnicBand flip className="absolute -right-6 top-0 hidden h-full opacity-[0.13] lg:block" />
      <MotifDiamond className="absolute right-[18%] top-8 size-9 rotate-6 opacity-35 md:size-11" />
      <MotifRing className="absolute left-[14%] top-16 size-7 opacity-30" />
      <MotifZigzag className="absolute left-[8%] bottom-24 hidden w-20 opacity-30 sm:block" />
      <MotifTriangles className="absolute right-[10%] bottom-20 hidden w-24 opacity-30 sm:block" />
      <MotifDotChain className="absolute left-[26%] top-10 hidden h-20 opacity-35 md:block" />
      <MotifWave className="absolute bottom-28 right-[26%] hidden w-24 opacity-30 md:block" />
      <SparkleDoodle className="absolute left-[30%] bottom-40 size-5 opacity-45" />
      <SparkleDoodle className="absolute right-[32%] top-24 size-4 opacity-40" />
    </div>
  )
}

/** Small accents floating around the sign-in card heading. */
export function SigninDoodles() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <MotifDiamond className="absolute -right-4 top-1 size-7 rotate-12 opacity-40" />
      <MotifDotChain className="absolute -left-3 top-8 h-14 opacity-40" />
      <MotifWave className="absolute -bottom-1 right-4 hidden w-24 opacity-35 sm:block" />
    </div>
  )
}

/** Full-width running-stitch rule — a softer section divider. */
export function StitchDivider({ className }: DoodleProps) {
  return (
    <div aria-hidden="true" className={`pointer-events-none flex justify-center ${className ?? ""}`}>
      <svg viewBox="0 0 220 16" fill="none" className="w-full max-w-3xl opacity-45">
        <path
          d="M3 11 C 40 4, 80 13, 112 8 C 145 3, 185 12, 217 6"
          {...S}
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeDasharray="9 8"
        />
      </svg>
    </div>
  )
}

/** Ethnic strip seated on the footer's bottom rule. */
export function FooterDoodles() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-4 hidden justify-center px-6 md:flex">
      <EthnicStrip className="w-full max-w-md opacity-40" />
    </div>
  )
}
