"use client"

/**
 * Hold-to-confirm button (spec Section 8) for destructive actions
 * ("Cancel order, delete listing, request refund…").
 *
 * Motion contract:
 * - a clip-path overlay fills left→right over 2s LINEAR while the pointer
 *   is held; releasing early rewinds in 200ms ease-out
 * - the button keeps the standard press scale (0.97)
 * - keyboard users confirm instantly with Enter/Space (no 2s wait, no
 *   animation) — keyboard actions are never animated (Section 7.2)
 * - reduced motion: the fill still tracks the hold (it is feedback, not
 *   decoration) but there is no release transition
 *
 * The rAF loop lives in an effect keyed on `holding`, so ref writes stay
 * inside effect lifecycle (react-hooks/immutability clean) and cleanup
 * cancels mid-flight frames on unmount.
 */
import * as React from "react"

import { cn } from "@/lib/utils"

const HOLD_MS = 2000

export function HoldConfirmButton({
  label,
  holdLabel = "Keep holding…",
  confirmLabel = "Release to confirm",
  onConfirm,
  className,
  disabled = false,
}: {
  /** What the button says before any interaction. */
  label: string
  /** Screen-reader announcement while the hold is in progress. */
  holdLabel?: string
  /** Visible label once the 2s hold completes (pointer path only). */
  confirmLabel?: string
  onConfirm: () => void
  className?: string
  disabled?: boolean
}) {
  const [progress, setProgress] = React.useState(0) // 0…1
  const [holding, setHolding] = React.useState(false)
  const [done, setDone] = React.useState(false)
  const onConfirmRef = React.useRef(onConfirm)

  React.useEffect(() => {
    onConfirmRef.current = onConfirm
  }, [onConfirm])

  React.useEffect(() => {
    if (!holding) return
    const startedAt = performance.now()
    let raf = 0
    let settle = 0

    const tick = () => {
      const p = Math.min(1, (performance.now() - startedAt) / HOLD_MS)
      setProgress(p)
      if (p >= 1) {
        setDone(true)
        onConfirmRef.current()
        settle = window.setTimeout(() => {
          setHolding(false)
          setProgress(0)
          setDone(false)
        }, 150)
        return
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(settle)
    }
  }, [holding])

  function release() {
    // Early release: rewind (the 200ms clip transition handles the ease).
    if (!done) {
      setHolding(false)
      setProgress(0)
    }
  }

  return (
    <button
      type="button"
      disabled={disabled}
      // Keyboard path: instant confirm, never animated (Section 7.2).
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          setHolding(false)
          setProgress(0)
          setDone(false)
          onConfirmRef.current()
        }
      }}
      onPointerDown={(e) => {
        // Only the primary button starts a hold; ignore extra touches
        // (Section 12: capture pointer events in drags).
        if (e.button !== 0 || (e.pointerType === "touch" && !e.isPrimary)) return
        e.currentTarget.setPointerCapture(e.pointerId)
        setHolding(true)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      className={cn(
        "pressable relative inline-flex min-h-11 items-center justify-center overflow-hidden rounded-md border border-danger/40 bg-transparent px-4 text-small font-medium text-danger",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger",
        "disabled:pointer-events-none disabled:opacity-50",
        className,
      )}
      aria-live="polite"
    >
      {/* Fill overlay: while holding, the clip tracks the rAF progress
          exactly (linear by nature); on release it rewinds 200ms ease-out.
          The background itself is only painted while a sweep is visible —
          at rest the span is clipped to nothing and carries no background,
          so contrast checkers resolve the label against the real surface
          instead of the hidden fill (Step 16 a11y). */}
      <span
        aria-hidden="true"
        className={cn(
          "absolute inset-0",
          (holding || progress > 0) && "bg-danger",
        )}
        style={{
          clipPath: `inset(0 ${100 - progress * 100}% 0 0)`,
          transition: holding ? "none" : "clip-path 200ms var(--ease-out)",
        }}
      />
      <span
        className={cn(
          "relative z-10 transition-colors 160ms ease",
          progress > 0 && "text-accent-contrast",
        )}
      >
        {done ? confirmLabel : label}
      </span>
      <span className="sr-only">{holding && !done ? holdLabel : null}</span>
    </button>
  )
}
