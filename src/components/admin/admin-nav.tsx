"use client"

/**
 * Admin console navigation (Step 15, D-078). Desktop: a sticky left rail;
 * mobile: a horizontal chip strip. The active link is underlined via
 * pathname — no JS state, no animation (spec 3.13: admin surfaces stay
 * minimal and fast).
 */
import Link from "next/link"
import { usePathname } from "next/navigation"

export const ADMIN_NAV = [
  { href: "/admin", label: "Home" },
  { href: "/admin/orders", label: "Orders" },
  { href: "/admin/ledger", label: "Ledger" },
  { href: "/admin/payouts", label: "Payouts" },
  { href: "/admin/disputes", label: "Disputes" },
  { href: "/admin/kyc", label: "Verification" },
  { href: "/admin/listings", label: "Listings" },
  { href: "/admin/reviews", label: "Reviews" },
  { href: "/admin/flags", label: "Flags" },
  { href: "/admin/tailors", label: "Tailors" },
  { href: "/admin/coupons", label: "Coupons" },
  { href: "/admin/fees", label: "Fees" },
  { href: "/admin/audit", label: "Audit log" },
] as const

export function AdminNav() {
  const pathname = usePathname()

  return (
    <nav aria-label="Admin console">
      {/* Desktop rail */}
      <ul className="hidden flex-col gap-0.5 lg:flex">
        {ADMIN_NAV.map((item) => {
          const active =
            item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href)
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`block rounded-md px-3 py-1.5 text-small focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  active
                    ? "bg-surface-2 font-medium text-foreground"
                    : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                }`}
              >
                {item.label}
              </Link>
            </li>
          )
        })}
      </ul>

      {/* Mobile chip strip */}
      <ul className="flex gap-2 overflow-x-auto pb-1 lg:hidden [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {ADMIN_NAV.map((item) => {
          const active =
            item.href === "/admin" ? pathname === "/admin" : pathname.startsWith(item.href)
          return (
            <li key={item.href} className="shrink-0">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex whitespace-nowrap rounded-full border px-3 py-1.5 text-small focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  active
                    ? "border-accent bg-accent text-accent-contrast"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                {item.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
