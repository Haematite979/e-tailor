"use client"

/**
 * Before/after comparison slider (spec Section 8): the BEFORE image is
 * clipped with `inset(0 X% 0 0)` driven by pointer drag — no transition
 * while dragging (the clip tracks the pointer exactly); keyboard arrows
 * move the divider instantly (keyboard actions are never animated, 7.2).
 * Exposed as a slider widget (role="slider") with Home/End support.
 */
import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { ChevronsLeftRightIcon } from "@hugeicons/core-free-icons"
export function BeforeAfter({
  before,
  after,
  alt,
}: {
  before: string
  after: string
  alt: string
}) {
  const [pos, setPos] = React.useState(50) // divider position, 0–100 from left
  const dragging = React.useRef(false)
  const frame = React.useRef<HTMLDivElement | null>(null)

  const setFromClientX = React.useCallback((clientX: number) => {
    const rect = frame.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) return
    const pct = ((clientX - rect.left) / rect.width) * 100
    setPos(Math.min(100, Math.max(0, pct)))
  }, [])

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || (e.pointerType === "touch" && !e.isPrimary)) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragging.current = true
    setFromClientX(e.clientX)
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!dragging.current) return
    setFromClientX(e.clientX)
  }

  function onPointerUp() {
    dragging.current = false
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 10 : 5
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      setPos((p) => Math.max(0, p - step))
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      setPos((p) => Math.min(100, p + step))
    } else if (e.key === "Home") {
      e.preventDefault()
      setPos(0)
    } else if (e.key === "End") {
      e.preventDefault()
      setPos(100)
    }
  }

  return (
    <div
      ref={frame}
      className="relative aspect-[4/3] w-full touch-none select-none overflow-hidden rounded-md border border-border"
      style={{ clipPath: "inset(0)" }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {/* AFTER — the base layer (result) */}
      <img src={after} alt={`${alt} — after`} className="absolute inset-0 size-full object-cover" draggable={false} />
      <span
        aria-hidden="true"
        className="absolute bottom-2 right-2 rounded-full bg-surface/90 px-2 py-0.5 text-xs font-semibold text-foreground shadow-sm"
      >
        After
      </span>

      {/* BEFORE — clipped from the left edge to the divider */}
      <div
        className="absolute inset-0"
        style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
        aria-hidden="true"
      >
        <img
          src={before}
          alt=""
          className="absolute inset-0 size-full object-cover"
          draggable={false}
        />
        <span className="absolute bottom-2 left-2 rounded-full bg-surface/90 px-2 py-0.5 text-xs font-semibold text-foreground shadow-sm">
          Before
        </span>
      </div>

      {/* Divider + handle. The whole frame is the slider; the handle is
          the visible affordance and stays hit-friendly (44px). */}
      <div
        aria-hidden="true"
        className="absolute inset-y-0 w-0.5 bg-surface shadow-sm"
        style={{ left: `${pos}%` }}
      />
      <div
        aria-hidden="true"
        className="pressable absolute top-1/2 flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface text-foreground shadow-md"
        style={{ left: `${pos}%`, transformOrigin: "center" }}
      >
        <HugeiconsIcon icon={ChevronsLeftRightIcon} className="size-4" />
      </div>

      {/* Keyboard/screen-reader control — invisible overlay slider */}
      <div
        role="slider"
        tabIndex={0}
        aria-label={`Before and after comparison for ${alt}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pos)}
        aria-valuetext={`${Math.round(pos)}% before shown`}
        onKeyDown={onKeyDown}
        className="absolute inset-0 cursor-ew-resize focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      />
    </div>
  )
}
