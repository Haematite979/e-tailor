"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { toggleFavorite } from "@/app/actions/favorites"
import { cn } from "@/lib/utils"
import { HugeiconsIcon } from "@hugeicons/react"
import { HeartIcon } from "@hugeicons/core-free-icons"

/**
 * Save / favourite button — Section 9/11 spec: instant feedback with a
 * quick scale pulse driven by a CSS transition (never keyframes),
 * optimistic state, and a 44px tap target.
 *
 * Two modes:
 *  - Wired (kind + id): optimistic toggle against the toggleFavorite
 *    action; failures revert with a toast. Anonymous visitors go to
 *    sign-in with a callback URL. On cached (ISR) pages pass
 *    autoHydrate so the real saved-state loads after mount.
 *  - Demo (no kind): local-only toggle for the UI-kit showcase.
 */
export function SaveButton({
  saved: savedProp,
  onToggle,
  kind,
  id,
  autoHydrate = false,
  className,
  ...props
}: React.ComponentProps<"button"> & {
  saved?: boolean
  onToggle?: (saved: boolean) => void
  /** Wire to the database: "tailor" | "listing". */
  kind?: "tailor" | "listing"
  id?: string
  /** Fetch saved-state from /api/favorites after mount (ISR pages). */
  autoHydrate?: boolean
}) {
  const router = useRouter()
  const [saved, setSaved] = React.useState(savedProp ?? false)
  const [popped, setPopped] = React.useState(false)
  const [pending, setPending] = React.useState(false)
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  React.useEffect(() => () => clearTimeout(timer.current), [])

  // Cached pages don't know the session server-side — hydrate once.
  React.useEffect(() => {
    if (!autoHydrate || !kind || !id || savedProp !== undefined) return
    let alive = true
    fetch(`/api/favorites?kind=${kind}&id=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { saved?: boolean } | null) => {
        if (alive && data && typeof data.saved === "boolean") setSaved(data.saved)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [autoHydrate, kind, id, savedProp])

  const wired = kind !== undefined && id !== undefined

  const toggle = async () => {
    if (pending) return
    const next = !saved
    setSaved(next)
    onToggle?.(next)
    // One-shot pulse via transition: pop to 1.2, release back after 140ms
    setPopped(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setPopped(false), 140)

    if (!wired) return // demo mode

    setPending(true)
    const result = await toggleFavorite({ kind, id })
    setPending(false)

    if (result.ok) {
      if (result.saved) toast("Saved. Find it any time under Saved in your account.")
      return
    }

    // Revert the optimistic flip.
    setSaved(!next)
    if (result.code === "UNAUTHENTICATED") {
      toast("Sign in to save tailors and services.")
      const here = window.location.pathname + window.location.search
      router.push(`/signin?callbackUrl=${encodeURIComponent(here)}`)
      return
    }
    toast.error(result.error)
  }

  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={saved ? "Remove from saved" : "Save for later"}
      aria-busy={pending}
      onClick={toggle}
      className={cn(
        "pressable relative z-20 inline-flex size-11 items-center justify-center rounded-full",
        "bg-surface/90 text-foreground shadow-sm backdrop-blur-sm",
        popped && "scale-[1.18]",
        className,
      )}
      {...props}
    >
      <HugeiconsIcon icon={HeartIcon}
        aria-hidden="true"
        className={cn(
          "size-5 transition-[fill,color] duration-150 ease-out",
          saved ? "fill-danger text-danger" : "fill-none",
        )}
      />
    </button>
  )
}
