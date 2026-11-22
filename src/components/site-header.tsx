import Link from "next/link"

import { Logo, LogoGlyph } from "@/components/logo"
import { ThemeToggle } from "@/components/theme-toggle"
import { AccountMenu } from "@/components/header/account-menu"
import { CartBadge } from "@/components/header/cart-badge"
import { LiveBadges } from "@/components/header/live-badges"
import { MobileMenu } from "@/components/header/mobile-menu"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { cartCount, readCart } from "@/lib/cart"
import { db } from "@/lib/db"
import { getActiveRole, getCurrentUser } from "@/lib/rbac"

const NAV_LINKS = [
  { href: "/#tailors", label: "Browse tailors" },
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#categories", label: "Categories" },
] as const

/*
 * Floating-pill navbar (D-113, after the navbar.gallery "Zenwood" inspo):
 * instead of one full-width bar, three white islands float over the page —
 * a status pill, a logo+links pill, and an actions cluster — each
 * rounded-full with a hairline border, translucent surface and the soft
 * --shadow-float token. The header container itself is transparent, so on
 * the home page the hero slides underneath the islands (the hero pulls up
 * by --header-clear). All existing functionality (search, cart, messages,
 * bell, role-aware account menu, mobile drawer) is unchanged — this is a
 * reskin of the same elements.
 *
 * Every pill keeps the 44px minimum touch target: icon links are size-11
 * inside py-1 pills, giving a uniform 52px island height.
 */
const PILL =
  "flex shrink-0 items-center rounded-full border border-border bg-surface/95 py-1 shadow-float backdrop-blur-md"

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
    <header className="sticky top-0 z-40">
      <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-3 sm:px-6 lg:px-8">
        {/* Left island — status pill on desktop; hamburger + logo on mobile.
         * The status chip is the inspo's "available for projects" badge:
         * green dot + lowercase label. Marketplace translation: the board
         * is live, tailors are taking orders. xl+ only — at lg the axis
         * spends its width on the CTAs instead (decorative first to go). */}
        <div className="hidden items-center xl:flex">
          <div className={cn(PILL, "px-4")}>
            <p className="flex h-11 items-center gap-2.5 text-small font-medium text-foreground">
              <span className="relative flex size-2" aria-hidden="true">
                {/* static halo — no keyframes (Section 9) */}
                <span className="absolute inline-flex h-full w-full rounded-full bg-success opacity-30" />
                <span className="relative inline-flex size-2 rounded-full bg-success" />
              </span>
              open for orders
            </p>
          </div>
        </div>

        {/* Mobile island: hamburger + logo in one pill */}
        <div className={cn(PILL, "gap-0.5 pl-1 pr-4 md:hidden")}>
          <MobileMenu user={user} activeRole={activeRole} />
          <Link
            href="/"
            className="pressable ml-1 flex items-center rounded-full"
            aria-label="Fitisha home"
          >
            <Logo />
          </Link>
        </div>

        {/* Center island — logo badge + primary links (md+) */}
        <div className={cn(PILL, "hidden gap-1 pl-1.5 pr-2 md:flex")}>
          <Link
            href="/"
            className="pressable flex h-11 items-center gap-2 rounded-full pl-1.5 pr-3"
            aria-label="Fitisha home"
          >
            <span className="flex size-8 items-center justify-center rounded-full bg-accent text-accent-contrast">
              <LogoGlyph className="size-[18px]" />
            </span>
            <span className="font-display text-xl font-extrabold tracking-tight text-foreground">
              Fitisha
            </span>
          </Link>
          <nav aria-label="Main" className="flex items-center">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="flex h-11 items-center rounded-full px-4 text-small font-medium text-foreground transition-colors duration-150 ease-out hoverfine:hover:bg-surface-hover"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>

        {/* Right island — one white pill per session state, matching the
         * inspo's single right-hand island. Signed in: theme, Messages,
         * bell, cart + the avatar circle beside it. Signed out: the same
         * icons, a hairline, then the CTAs — so the axis reads as three
         * islands total (status / nav / actions) on desktop. Below sm the
         * pill holds Messages + bell (signed in) or just Sign in (signed
         * out); theme + cart stay in the drawer (Step 11). */}
        <div className="flex items-center gap-2">
          {user ? (
            <>
              <div className={cn(PILL, "gap-0.5 px-1")}>
                <div className="hidden sm:block">
                  <ThemeToggle />
                </div>
                {badges}
                <div className="hidden sm:block">
                  <CartBadge initialCount={cartCount(cartItems)} />
                </div>
              </div>
              <AccountMenu user={user} activeRole={activeRole} />
            </>
          ) : (
            <div className={cn(PILL, "gap-0.5 px-1")}>
              <div className="hidden sm:block">
                <ThemeToggle />
              </div>
              <div className="hidden sm:block">
                <CartBadge initialCount={cartCount(cartItems)} />
              </div>
              <span
                className="mx-1.5 hidden h-5 w-px bg-border sm:block"
                aria-hidden="true"
              />
              <Button
                asChild
                variant="ghost"
                className="hidden h-11 px-4 text-foreground hoverfine:hover:bg-surface-hover lg:flex"
              >
                <Link href="/studio/onboarding">Become a tailor</Link>
              </Button>
              <Button asChild className="h-11 px-5">
                <Link href="/signin">Sign in</Link>
              </Button>
            </div>
          )}
        </div>
      </div>
    </header>
  )
}
