import Link from "next/link"
import { Logo } from "@/components/logo"
import { FooterDoodles } from "@/components/doodles"

const FOOTER_SECTIONS = [
  {
    heading: "Marketplace",
    links: [
      { label: "Browse tailors", href: "/#tailors" },
      { label: "Categories", href: "/#categories" },
      { label: "How it works", href: "/#how-it-works" },
      { label: "Reviews", href: "/#tailors" },
    ],
  },
  {
    heading: "For tailors",
    links: [
      { label: "Become a tailor", href: "/studio/onboarding" },
      { label: "Tailor guide", href: "/#how-it-works" },
      { label: "Earnings & payouts", href: "/#how-it-works" },
      { label: "Verification", href: "/#how-it-works" },
    ],
  },
  {
    heading: "Support",
    links: [
      { label: "Help centre", href: "/#how-it-works" },
      { label: "Contact us", href: "/#how-it-works" },
      { label: "Report a problem", href: "/#how-it-works" },
    ],
  },
  {
    heading: "Legal",
    links: [
      { label: "Terms of service", href: "/#how-it-works" },
      { label: "Privacy policy", href: "/#how-it-works" },
      { label: "Escrow terms", href: "/#how-it-works" },
    ],
  },
] as const

/**
 * Marketplace footer with the escrow trust line. Sticks to the bottom on
 * short pages (flex column root layout) and is pushed down when content
 * overflows.
 */
export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-border bg-surface">
      <div className="mx-auto w-full max-w-[1280px] px-4 py-12 sm:px-6">
        <div className="grid grid-cols-2 gap-8 md:grid-cols-6">
          <div className="col-span-2 flex flex-col gap-4">
            <Logo />
            <p className="max-w-xs text-small text-muted-foreground">
              Nigeria&apos;s trusted marketplace for custom tailoring. Your money
              is held safely in escrow until you approve the work.
            </p>
          </div>
          {FOOTER_SECTIONS.map((section) => (
            <nav key={section.heading} aria-label={section.heading} className="flex flex-col gap-3">
              <h2 className="text-small font-semibold text-foreground">{section.heading}</h2>
              <ul className="flex flex-col gap-2.5">
                {section.links.map((link) => (
                  <li key={link.label}>
                    <Link
                      href={link.href}
                      className="text-small text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
        <div className="relative mt-10 flex flex-col gap-3 border-t border-border pt-6 text-small text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <FooterDoodles />
          <p>© 2026 Fitisha. Made with care in Lagos.</p>
          <p className="flex items-center gap-2">
            <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 text-success">
              <path
                d="M8 1.5 3 4v4c0 3 2.1 5.4 5 6.5 2.9-1.1 5-3.5 5-6.5V4L8 1.5Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <path
                d="m5.5 8 1.8 1.8L10.8 6.3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            Payments protected by escrow
          </p>
        </div>
      </div>
    </footer>
  )
}
