"use client"

import { useTheme } from "next-themes"
import { HugeiconsIcon } from "@hugeicons/react"
import { Moon02Icon, Sun03Icon } from "@hugeicons/core-free-icons"
/**
 * Theme toggle. Both icons are rendered and swapped with CSS based on the
 * active `[data-theme]`, so there is no hydration mismatch and no layout
 * shift. Icon swap is a color/opacity change only — instant, per the
 * "no animation on frequently used controls" rule.
 */
export function ThemeToggle() {
  const { setTheme, resolvedTheme } = useTheme()

  return (
    <button
      type="button"
      aria-label={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      className="pressable inline-flex size-11 items-center justify-center rounded-full text-foreground hover:bg-surface-hover"
    >
      <HugeiconsIcon icon={Sun03Icon} className="size-5 dark:hidden" aria-hidden="true" />
      <HugeiconsIcon icon={Moon02Icon} className="hidden size-5 dark:block" aria-hidden="true" />
    </button>
  )
}
