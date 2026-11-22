"use client"

import * as React from "react"
import Link from "next/link"
import { signOut } from "next-auth/react"
import { switchRoleAction } from "@/app/actions/auth"
import { Button } from "@/components/ui/button"
import { ThemeToggle } from "@/components/theme-toggle"
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer"
import { formatPhoneForDisplay } from "@/lib/phone"
import type { SessionUser } from "@/lib/rbac"
import type { Role } from "@/lib/types"

import { ROLE_LABELS } from "@/components/header/account-menu"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  LogOutIcon,
  MessageSquareIcon,
  ScissorsIcon,
  Shield01Icon,
  ShoppingBag01Icon,
  StarIcon,
  Tick02Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"

const NAV_LINKS = [
  { href: "/#tailors", label: "Browse tailors" },
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#categories", label: "Categories" },
] as const

const MENU_ICON_LABEL = "Open menu"

/**
 * Mobile navigation drawer (Vaul, the Section 6/9 pattern). Auth-aware:
 * shows area links, the role switch, and sign-out for signed-in users.
 */
export function MobileMenu({
  user,
  activeRole,
}: {
  user: SessionUser | null
  activeRole: Role | null
}) {
  const [open, setOpen] = React.useState(false)
  const close = () => setOpen(false)

  const isTailor = user?.roles.includes("TAILOR") ?? false
  const isAdmin = user?.roles.includes("ADMIN") ?? false

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>
        <Button variant="ghost" size="icon" className="size-11 md:hidden" aria-label={MENU_ICON_LABEL}>
          <svg
            viewBox="0 0 24 24"
            className="size-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader className="text-left">
          <DrawerTitle className="font-display text-h3">Fitisha</DrawerTitle>
          <DrawerDescription>
            {user
              ? `Signed in as ${user.name ?? (user.phone ? formatPhoneForDisplay(user.phone) : "you")}`
              : "Find a trusted tailor near you."}
          </DrawerDescription>
        </DrawerHeader>
        <nav aria-label="Mobile" className="flex flex-col gap-1 p-4 pt-0">
          {NAV_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={close}
              className="flex min-h-11 items-center rounded-md px-3 text-body font-medium text-foreground hover:bg-surface-hover"
            >
              {link.label}
            </Link>
          ))}

          <Link
            href="/cart"
            onClick={close}
            className="flex min-h-11 items-center gap-2 rounded-md px-3 text-body font-medium text-foreground hover:bg-surface-hover"
          >
            <HugeiconsIcon icon={ShoppingBag01Icon} className="size-4" aria-hidden="true" /> Cart
          </Link>

          <div className="mt-3 flex flex-col gap-1 border-t border-border pt-4">
            {user ? (
              <>
                {user.roles.length > 1 ? (
                  <p className="px-3 pb-1 text-small text-muted-foreground">
                    Viewing as {activeRole ? ROLE_LABELS[activeRole] : ROLE_LABELS.CUSTOMER}
                  </p>
                ) : null}
                {user.roles.length > 1
                  ? user.roles.map((role) => (
                      <form key={role} action={switchRoleAction}>
                        <input type="hidden" name="role" value={role} />
                        <input type="hidden" name="next" value="/account" />
                        <button
                          type="submit"
                          className="flex min-h-11 w-full items-center rounded-md px-3 text-body font-medium text-foreground hover:bg-surface-hover"
                        >
                          Switch to {ROLE_LABELS[role]}
                          {activeRole === role ? (
                            <HugeiconsIcon icon={Tick02Icon} className="ml-auto size-4 text-success" aria-hidden="true" />
                          ) : null}
                        </button>
                      </form>
                    ))
                  : null}
                <Link
                  href="/account"
                  onClick={close}
                  className="flex min-h-11 items-center gap-2 rounded-md px-3 text-body font-medium text-foreground hover:bg-surface-hover"
                >
                  <HugeiconsIcon icon={UserIcon} className="size-4" aria-hidden="true" /> My account
                </Link>
                <Link
                  href={activeRole === "TAILOR" ? "/studio/messages" : "/messages"}
                  onClick={close}
                  className="flex min-h-11 items-center gap-2 rounded-md px-3 text-body font-medium text-foreground hover:bg-surface-hover"
                >
                  <HugeiconsIcon icon={MessageSquareIcon} className="size-4" aria-hidden="true" /> Messages
                </Link>
                {isTailor ? (
                  <>
                    <Link
                      href="/studio"
                      onClick={close}
                      className="flex min-h-11 items-center gap-2 rounded-md px-3 text-body font-medium text-foreground hover:bg-surface-hover"
                    >
                      <HugeiconsIcon icon={ScissorsIcon} className="size-4" aria-hidden="true" /> My studio
                    </Link>
                    <Link
                      href="/studio/reviews"
                      onClick={close}
                      className="flex min-h-11 items-center gap-2 rounded-md px-3 text-body font-medium text-foreground hover:bg-surface-hover"
                    >
                      <HugeiconsIcon icon={StarIcon} className="size-4" aria-hidden="true" /> My reviews
                    </Link>
                  </>
                ) : (
                  <Link
                    href="/studio/onboarding"
                    onClick={close}
                    className="flex min-h-11 items-center gap-2 rounded-md px-3 text-body font-medium text-foreground hover:bg-surface-hover"
                  >
                    <HugeiconsIcon icon={ScissorsIcon} className="size-4" aria-hidden="true" /> Become a tailor
                  </Link>
                )}
                {isAdmin ? (
                  <Link
                    href="/admin"
                    onClick={close}
                    className="flex min-h-11 items-center gap-2 rounded-md px-3 text-body font-medium text-foreground hover:bg-surface-hover"
                  >
                    <HugeiconsIcon icon={Shield01Icon} className="size-4" aria-hidden="true" /> Admin console
                  </Link>
                ) : null}
                <Button
                  variant="secondary"
                  size="lg"
                  className="w-full"
                  type="button"
                  onClick={() => {
                    // Stay on the current origin — see account-menu.tsx.
                    void signOut({ redirect: false }).then(() => {
                      window.location.assign("/")
                    })
                  }}
                >
                  <HugeiconsIcon icon={LogOutIcon} aria-hidden="true" /> Sign out
                </Button>
                {/* Theme lives here on mobile — the header toggle hides
                    below sm to make room for Messages + bell (Step 11). */}
                <div className="flex justify-end pt-1">
                  <ThemeToggle />
                </div>
              </>
            ) : (
              <>
                <Button asChild size="lg" className="w-full">
                  <Link href="/signin" onClick={close}>
                    Sign in
                  </Link>
                </Button>
                <Button asChild variant="secondary" size="lg" className="w-full">
                  <Link href="/studio/onboarding" onClick={close}>
                    Become a tailor
                  </Link>
                </Button>
                <div className="flex justify-end pt-1">
                  <ThemeToggle />
                </div>
              </>
            )}
          </div>
        </nav>
      </DrawerContent>
    </Drawer>
  )
}
