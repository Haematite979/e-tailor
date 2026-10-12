"use client"

import * as React from "react"
import { HeartIcon } from "lucide-react"

import { cn } from "@/lib/utils"

/**
 * Save / favourite button — Section 9 spec: instant feedback with a quick
 * scale pulse driven by a CSS transition (never keyframes), optimistic
 * state, and a 44px tap target.
 */
export function SaveButton({
  saved: savedProp = false,
  onToggle,
  className,
  ...props
}: React.ComponentProps<"button"> & {
  saved?: boolean
  onToggle?: (saved: boolean) => void
}) {
  const [saved, setSaved] = React.useState(savedProp)
  const [popped, setPopped] = React.useState(false)
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  React.useEffect(() => () => clearTimeout(timer.current), [])

  const toggle = () => {
    const next = !saved
    setSaved(next)
    onToggle?.(next)
    // One-shot pulse via transition: pop to 1.2, release back after 140ms
    setPopped(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setPopped(false), 140)
  }

  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={saved ? "Remove from saved" : "Save for later"}
      onClick={toggle}
      className={cn(
        "pressable relative z-20 inline-flex size-11 items-center justify-center rounded-full",
        "bg-surface/90 text-foreground shadow-sm backdrop-blur-sm",
        popped && "scale-[1.18]",
        className,
      )}
      {...props}
    >
      <HeartIcon
        aria-hidden="true"
        className={cn(
          "size-5 transition-[fill,color] duration-150 ease-out",
          saved ? "fill-danger text-danger" : "fill-none",
        )}
      />
    </button>
  )
}
