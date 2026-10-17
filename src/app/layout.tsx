import type { Metadata, Viewport } from "next"
import { Figtree, Geist_Mono } from "next/font/google"
import "./globals.css"

import { ThemeProvider } from "@/components/theme-provider"
import { SiteHeader } from "@/components/site-header"
import { SiteFooter } from "@/components/site-footer"
import { Toaster } from "@/components/ui/sonner"

/* Figtree — geometric sans in the spirit of Spotify's Circular; variable
   weight 300–900 so display sizes can go bold. Self-hosted, swap fallback. */
const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
  display: "swap",
})

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
})

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXTAUTH_URL ?? "http://localhost:3000"),
  title: {
    default: "E-Tailor — Trusted tailors, made to measure",
    template: "%s · E-Tailor",
  },
  description:
    "Nigeria's trusted marketplace for custom tailoring and alterations. Browse verified tailors, pay safely into escrow, and track your order to delivery.",
  keywords: ["tailor", "tailoring", "custom clothes", "alterations", "Nigeria", "escrow"],
  openGraph: {
    title: "E-Tailor — Trusted tailors, made to measure",
    description:
      "Browse verified tailors, pay safely into escrow, and track your order to delivery.",
    type: "website",
    siteName: "E-Tailor",
  },
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f7f6" },
    { media: "(prefers-color-scheme: dark)", color: "#121212" },
  ],
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" data-scroll-behavior="smooth" suppressHydrationWarning>
      <body
        className={`${figtree.variable} ${geistMono.variable} bg-background font-sans text-foreground antialiased`}
      >
        <ThemeProvider>
          {/* Keyboard-only reveal — intentionally unanimated (Section 7.2) */}
          <a
            href="#main"
            className="skip-link rounded-md border border-border bg-surface px-4 py-2.5 text-small font-semibold text-foreground shadow-md"
          >
            Skip to content
          </a>
          <div className="flex min-h-screen flex-col">
            <SiteHeader />
            <main id="main" className="flex-1">
              {children}
            </main>
            <SiteFooter />
          </div>
          <Toaster />
        </ThemeProvider>
      </body>
    </html>
  )
}
