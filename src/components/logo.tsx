import { cn } from "@/lib/utils"

/**
 * Needle-and-thread mark. The mark is a simple SVG so it ships
 * with the HTML (no extra request on slow networks).
 *
 * LogoGlyph — the bare mark (currentColor, inherits size from className);
 * the header's floating-pill logo badge (D-113) recolors it on the accent
 * disc. Logo — mark + wordmark, the default lockup used across the app.
 */
export function LogoGlyph({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      className={cn("size-8 shrink-0", className)}
      fill="none"
    >
      {/* Needle */}
      <path
        d="M6 26 L22 10"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path d="M20 8 L24 12" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      {/* Thread */}
      <path
        d="M6 26 c 0 0 -2 -1.5 -1.5 -3.5 c 0.5 -2 3 -2 3.5 -4 c 0.5 -2 -2 -3 -1.5 -5 c 0.5 -2 4 -2.5 4 -5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        opacity="0.7"
      />
      {/* Eye of the needle */}
      <circle cx="23" cy="9" r="1.6" fill="currentColor" />
    </svg>
  )
}

/** Wordmark + needle-and-thread mark (the standard lockup). */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoGlyph className="size-8 text-accent-text" />
      <span className="font-display text-xl font-extrabold tracking-tight text-foreground">
        Fitisha
      </span>
    </span>
  )
}
