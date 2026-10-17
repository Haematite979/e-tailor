import Link from "next/link"

import { Logo } from "@/components/logo"
import { ThemeToggle } from "@/components/theme-toggle"
import { AccountMenu } from "@/components/header/account-menu"
import { CartBadge } from "@/components/header/cart-badge"
import { LiveBadges } from "@/components/header/live-badges"
import { MobileMenu } from "@/components/header/mobile-menu"
import { Button } from "@/components/ui/button"
import { cartCount, readCart } from "@/lib/cart"
import { db } from "@/lib/db"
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
 *
 * Step 11: the Messages icon + notification bell render with server-computed
 * counts and stay live over the shared SSE stream (client side).
 */
export async function SiteHeader() {
  const user = await getCurrentUser()
  const activeRole = user ? await getActiveRole(user) : null
  const cartItems = await readCart()

  let badges: React.ReactNode = null
  if (user) {
    const [convs, unreadNotifications, recent] = await Promise.all([
      db.conversation.findMany({
        where: { OR: [{ customerId: user.id }, { tailor: { userId: user.id } }] },
        select: { _count: { select: { messages: { where: { authorId: { not: user.id }, readAt: null } } } } },
      }),
      db.notification.count({ where: { userId: user.id, readAt: null } }),
      db.notification.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
    ])
    badges = (
      <LiveBadges
        meId={user.id}
        initialUnreadMessages={convs.reduce((sum, c) => sum + c._count.messages, 0)}
        initialUnreadNotifications={unreadNotifications}
        initialNotifications={recent.map((row) => {
          const p = (row.payload ?? {}) as { title?: string; body?: string; href?: string | null }
          return {
            id: row.id,
            type: row.type,
            title: p.title ?? "Update",
            body: p.body ?? "",
            href: p.href ?? null,
            readAt: row.readAt ? row.readAt.toISOString() : null,
            createdAt: row.createdAt.toISOString(),
          }
        })}
        messagesHref={activeRole === "TAILOR" ? "/studio/messages" : "/messages"}
      />
    )
  }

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
              className="flex h-11 items-center rounded-full px-4 text-small font-medium text-muted-foreground transition-colors duration-150 ease-out hover:bg-surface-hover hover:text-foreground"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          {/* Below sm, theme + cart live in the mobile drawer — the
              header keeps hamburger, logo, Messages, bell and avatar
              within 390px (Step 11 header grew by two icon groups). */}
          <div className="hidden sm:block">
            <ThemeToggle />
          </div>
          {badges}
          <div className="hidden sm:block">
            <CartBadge initialCount={cartCount(cartItems)} />
          </div>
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
