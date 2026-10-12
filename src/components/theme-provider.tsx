"use client"

import { ThemeProvider as NextThemesProvider } from "next-themes"

/**
 * Theme provider wired to the spec's `[data-theme="dark"]` selector.
 * System preference by default; user choice persists across visits.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider
      attribute="data-theme"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      {children}
    </NextThemesProvider>
  )
}
