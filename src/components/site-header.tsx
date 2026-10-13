import Link from "next/link"

import { Logo } from "@/components/logo"
import { ThemeToggle } from "@/components/theme-toggle"
import { AccountMenu } from "@/components/header/account-menu"
import { CartBadge } from "@/components/header/cart-badge"
import { MobileMenu } from "@/components/header/mobile-menu"
import { Button } from "@/components/ui/button"
import { cartCount, readCart } from "@/lib/cart"
import { getActiveRole, getCurrentUser } from "@/lib/rbac"

const NAV_LINKS = [
  { href: "/#tailors", label: "Browse tailors" },
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#categories", label: "Categories" },
] as const

/**
 * Marketplace header (server component). Session-aware: the account menu and
 * mobile drawer adapt to the signed-in user's DB roles (Step 4). The cart
 * badge shows the cookie cart's count (Step 8) — anonymous carts included,
 * per spec 3.1 "browse without an account, prompted at checkout".
 */
export async function SiteHeader() {
  const user = await getCurrentUser()
  const activeRole = user ? await getActiveRole(user) : null
  const cartItems = await readCart()

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-surface/90 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-[1280px] items-center gap-3 px-4 sm:px-6">
        <MobileMenu user={user} activeRole={activeRole} />

        <Link
          href="/"
          className="pressable flex items-center rounded-md"
          aria-label="E-Tailor home"
        >
          <Logo />
        </Link>

        {/* Desktop nav */}
        <nav aria-label="Main" className="ml-6 hidden items-center gap-1 md:flex">
          {NAV_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="flex h-11 items-center rounded-full px-4 text-small font-medium text-muted-foreground transition-colors duration-150 ease-out hover:bg-accent hover:text-foreground"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <ThemeToggle />
          <CartBadge initialCount={cartCount(cartItems)} />
          {user ? (
            <AccountMenu user={user} activeRole={activeRole} />
          ) : (
            <div className="hidden items-center gap-2 sm:flex">
              <Button asChild variant="secondary">
                <Link href="/studio/onboarding">Become a tailor</Link>
              </Button>
              <Button asChild>
                <Link href="/signin">Sign in</Link>
              </Button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
