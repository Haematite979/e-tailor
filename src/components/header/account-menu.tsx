"use client"

import Link from "next/link"
import { signOut } from "next-auth/react"
import { switchRoleAction } from "@/app/actions/auth"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { formatPhoneForDisplay } from "@/lib/phone"
import type { SessionUser } from "@/lib/rbac"
import type { Role } from "@/lib/types"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  LogOutIcon,
  MessageSquareIcon,
  Notebook02Icon,
  ScissorsIcon,
  Shield01Icon,
  StarIcon,
  Tick02Icon,
  UserIcon,
} from "@hugeicons/core-free-icons"

const ROLE_LABELS: Record<Role, string> = {
  CUSTOMER: "Customer",
  TAILOR: "Tailor",
  ADMIN: "Admin",
}

const ROLE_HOMES: Record<Role, string> = {
  CUSTOMER: "/account",
  TAILOR: "/studio",
  ADMIN: "/admin",
}

function displayName(user: SessionUser): string {
  if (user.name) return user.name
  if (user.phone) return formatPhoneForDisplay(user.phone)
  return "You"
}

function initials(user: SessionUser): string {
  const stripped = displayName(user).replace(/\s/g, "")
  return stripped.slice(0, 2).toUpperCase()
}

/**
 * Signed-in account menu (Step 4): area links, the Section 3.1 role switch
 * (shown when the user holds more than one role), and sign-out.
 */
export function AccountMenu({
  user,
  activeRole,
}: {
  user: SessionUser
  activeRole: Role | null
}) {
  const isTailor = user.roles.includes("TAILOR")
  const isAdmin = user.roles.includes("ADMIN")

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="pressable flex size-11 items-center justify-center rounded-full border border-border bg-surface/95 text-small font-semibold text-foreground shadow-float backdrop-blur-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {/* Initials are decorative; the sr-only text is the full accessible
            name. Keeps Label-in-Name valid (visible text ⊂ accessible name)
            without reading the initials to screen readers (Step 16 a11y). */}
        <span aria-hidden="true">{initials(user)}</span>
        <span className="sr-only">Account menu — signed in as {displayName(user)}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>
          <span className="block truncate">{displayName(user)}</span>
          {user.phone ? (
            <span className="block truncate text-small font-normal tabular-nums text-muted-foreground">
              {formatPhoneForDisplay(user.phone)}
            </span>
          ) : null}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />

        {user.roles.length > 1 ? (
          <>
            <DropdownMenuLabel className="text-muted-foreground">
              Viewing as {activeRole ? ROLE_LABELS[activeRole] : ROLE_LABELS.CUSTOMER}
            </DropdownMenuLabel>
            {user.roles.map((role) => (
              <form key={role} action={switchRoleAction}>
                <input type="hidden" name="role" value={role} />
                <input type="hidden" name="next" value={ROLE_HOMES[role]} />
                <DropdownMenuItem asChild>
                  <button type="submit" className="w-full cursor-pointer">
                    Switch to {ROLE_LABELS[role]}
                    {activeRole === role ? (
                      <HugeiconsIcon icon={Tick02Icon} className="ml-auto size-4 text-success" aria-hidden="true" />
                    ) : null}
                  </button>
                </DropdownMenuItem>
              </form>
            ))}
            <DropdownMenuSeparator />
          </>
        ) : null}

        <DropdownMenuItem asChild>
          <Link href="/account">
            <HugeiconsIcon icon={UserIcon} aria-hidden="true" /> My account
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href={activeRole === "TAILOR" ? "/studio/messages" : "/messages"}>
            <HugeiconsIcon icon={MessageSquareIcon} aria-hidden="true" /> Messages
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/requests">
            <HugeiconsIcon icon={Notebook02Icon} aria-hidden="true" /> My briefs
          </Link>
        </DropdownMenuItem>
        {isTailor ? (
          <>
            <DropdownMenuItem asChild>
              <Link href="/studio">
                <HugeiconsIcon icon={ScissorsIcon} aria-hidden="true" /> My studio
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/studio/reviews">
                <HugeiconsIcon icon={StarIcon} aria-hidden="true" /> My reviews
              </Link>
            </DropdownMenuItem>
          </>
        ) : (
          <DropdownMenuItem asChild>
            <Link href="/studio/onboarding">
              <HugeiconsIcon icon={ScissorsIcon} aria-hidden="true" /> Become a tailor
            </Link>
          </DropdownMenuItem>
        )}
        {isAdmin ? (
          <DropdownMenuItem asChild>
            <Link href="/admin">
              <HugeiconsIcon icon={Shield01Icon} aria-hidden="true" /> Admin console
            </Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />

        <DropdownMenuItem
          variant="destructive"
          onSelect={() => {
            /*
             * redirect:false — next-auth resolves relative callbackUrls
             * against the absolute NEXTAUTH_URL, which would strand users
             * behind a proxy (dev preview) on an unreachable host.
             * Navigate on the current origin instead.
             */
            void signOut({ redirect: false }).then(() => {
              window.location.assign("/")
            })
          }}
          className="cursor-pointer"
        >
          <HugeiconsIcon icon={LogOutIcon} aria-hidden="true" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export { ROLE_LABELS, ROLE_HOMES }
