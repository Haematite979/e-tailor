/**
 * Fitisha doodles — hand-drawn tailoring motifs for background decoration.
 *
 * Design rules (D-109):
 * - Every stroke uses the EXACT design tokens via CSS vars (var(--accent),
 *   var(--accent-text), var(--text), var(--text-muted), var(--border)) —
 *   no invented colours, automatic dark-theme adaptation.
 * - Decorative only: aria-hidden, pointer-events-none, absolute-positioned
 *   by the composite components; parents opt into `relative overflow-hidden`.
 * - "Strategic" placement means low density: hero corners, one stitch
 *   divider per page region, tiny accents around auth cards and the
 *   footer rule. Never behind body text.
 * - Wobble paths (slightly irregular beziers + rounded caps) give the
 *   hand-drawn feel; they echo the needle-and-thread logo mark.
 */

type DoodleProps = { className?: string }

/* ------------------------------------------------------------------ */
/* Primitives                                                          */
/* ------------------------------------------------------------------ */

/** Loose looping thread — echoes the logo's thread path. */
export function ThreadSquiggle({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 120 60" fill="none" aria-hidden="true" className={className}>
      <path
        d="M4 44 C 18 58, 34 50, 30 36 C 27 25, 12 26, 14 37 C 16 47, 38 52, 54 40 C 70 28, 62 12, 50 16 C 40 19, 44 32, 58 30 C 74 28, 84 16, 98 20 C 108 23, 112 30, 116 28"
        stroke="var(--accent)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** Running-stitch line (dashed hand-sewn curve). */
export function StitchLine({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 220 16" fill="none" aria-hidden="true" className={className}>
      <path
        d="M3 11 C 40 4, 80 13, 112 8 C 145 3, 185 12, 217 6"
        stroke="var(--accent)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeDasharray="9 8"
      />
    </svg>
  )
}

/** Measuring tape sweeping in a gentle S, with tick marks and end tab. */
export function TapeMeasure({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 150 74" fill="none" aria-hidden="true" className={className}>
      <path
        d="M6 60 C 30 70, 52 62, 60 44 C 68 26, 58 14, 74 10 C 92 6, 104 18, 122 14 C 132 12, 138 8, 144 6"
        stroke="var(--accent-text)"
        strokeWidth="7"
        strokeLinecap="round"
      />
      <path
        d="M22 66 l 3 -8 M44 63 l 3 -9 M66 44 l 9 2 M76 26 l 9 3 M104 12 l 4 9 M126 13 l 4 8"
        stroke="var(--surface)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <rect x="140" y="1" width="9" height="12" rx="3" fill="var(--accent-text)" />
    </svg>
  )
}

/** Four-hole button, slightly tilted. */
export function ButtonDoodle({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 44 44" fill="none" aria-hidden="true" className={className}>
      <circle cx="22" cy="22" r="17" stroke="var(--accent)" strokeWidth="2.6" />
      <circle cx="16" cy="17" r="2" fill="var(--accent)" />
      <circle cx="27" cy="16" r="2" fill="var(--accent)" />
      <circle cx="17" cy="28" r="2" fill="var(--accent)" />
      <circle cx="28" cy="27" r="2" fill="var(--accent)" />
      <path d="M17 18 C 21 21, 23 24, 27 26 M26 17 C 22 20, 20 23, 18 27" stroke="var(--accent)" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  )
}

/** Small open scissors. */
export function ScissorsDoodle({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 60 44" fill="none" aria-hidden="true" className={className}>
      <path d="M8 8 L 40 30 M40 30 l 6 4" stroke="var(--text-muted)" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M8 36 L 40 14 M40 14 l 6 -4" stroke="var(--text-muted)" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="9" cy="7" r="5.5" stroke="var(--accent)" strokeWidth="2.4" />
      <circle cx="9" cy="37" r="5.5" stroke="var(--accent)" strokeWidth="2.4" />
    </svg>
  )
}

/** Four-point sparkle. */
export function SparkleDoodle({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className={className}>
      <path
        d="M14 2 C 15 9, 18 12, 26 14 C 18 16, 15 19, 14 26 C 13 19, 10 16, 2 14 C 10 12, 13 9, 14 2 Z"
        stroke="var(--accent-strong)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Needle with a short trailing thread. */
export function NeedleDoodle({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 90 46" fill="none" aria-hidden="true" className={className}>
      <path d="M84 6 L 38 34" stroke="var(--accent-text)" strokeWidth="3" strokeLinecap="round" />
      <circle cx="86" cy="5" r="2.6" stroke="var(--accent-text)" strokeWidth="2" />
      <path
        d="M38 34 C 26 40, 16 36, 18 27 C 20 20, 30 21, 29 28 C 28 34, 16 36, 6 30"
        stroke="var(--accent)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** Thread spool with wound strands. */
export function SpoolDoodle({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 46 56" fill="none" aria-hidden="true" className={className}>
      <path d="M10 8 h26 M10 48 h26 M12 8 v40 M34 8 v40" stroke="var(--text-muted)" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M12 18 h22 M12 25 h22 M12 32 h22 M12 39 h22" stroke="var(--accent)" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M34 48 C 40 50, 43 52, 44 55" stroke="var(--accent)" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

/** Mini dress form (mannequin). */
export function DressFormDoodle({ className }: DoodleProps) {
  return (
    <svg viewBox="0 0 56 64" fill="none" aria-hidden="true" className={className}>
      <path
        d="M18 8 C 18 4, 38 4, 38 8 C 40 16, 44 20, 44 28 C 44 40, 36 44, 28 44 C 20 44, 12 40, 12 28 C 12 20, 16 16, 18 8 Z"
        stroke="var(--accent-text)"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <path d="M28 44 v8 M20 58 h16 M28 2 v6" stroke="var(--text-muted)" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M20 22 C 24 26, 32 26, 36 22" stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeDasharray="4 4" />
    </svg>
  )
}

/* ------------------------------------------------------------------ */
/* Composites — drop-in background layers                              */
/* ------------------------------------------------------------------ */

/** Hero background cluster: corners only, body text stays clean. */
export function HeroDoodles() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <TapeMeasure className="absolute -left-4 top-10 w-36 rotate-[24deg] opacity-45 sm:left-2 sm:w-44" />
      <ThreadSquiggle className="absolute right-0 top-14 hidden w-44 rotate-[-14deg] opacity-50 sm:block" />
      <SparkleDoodle className="absolute right-[24%] top-6 size-6 opacity-60" />
      <SparkleDoodle className="absolute left-[16%] top-24 hidden size-4 opacity-50 sm:block" />
      <ButtonDoodle className="absolute bottom-8 left-[12%] hidden size-11 rotate-[-18deg] opacity-55 sm:block" />
      <ScissorsDoodle className="absolute bottom-10 left-[22%] hidden w-16 rotate-[8deg] opacity-40 lg:block" />
      <NeedleDoodle className="absolute bottom-9 right-[10%] hidden w-24 rotate-[-20deg] opacity-50 sm:block" />
      <SparkleDoodle className="absolute bottom-16 right-[28%] size-5 opacity-55" />
    </div>
  )
}

/** Small accents that float around the sign-in card heading. */
export function SigninDoodles() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <SparkleDoodle className="absolute -left-2 -top-3 size-5 opacity-60" />
      <ButtonDoodle className="absolute -right-3 top-2 size-8 rotate-12 opacity-50" />
      <ThreadSquiggle className="absolute -bottom-2 right-6 hidden w-24 opacity-40 sm:block" />
    </div>
  )
}

/** Full-width running-stitch rule — a softer section divider. */
export function StitchDivider({ className }: DoodleProps) {
  return (
    <div aria-hidden="true" className={`pointer-events-none flex justify-center ${className ?? ""}`}>
      <StitchLine className="w-full max-w-3xl opacity-50" />
    </div>
  )
}

/** Flanking motifs for the footer bottom rule. */
export function FooterDoodles() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-3 hidden justify-between px-6 md:flex">
      <ScissorsDoodle className="w-12 rotate-[-6deg] opacity-40" />
      <DressFormDoodle className="w-9 rotate-[4deg] opacity-40" />
      <SpoolDoodle className="w-7 rotate-[8deg] opacity-40" />
    </div>
  )
}
