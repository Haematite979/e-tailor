import type { Metadata } from "next"
import Link from "next/link"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/rbac"
import { formatPhoneForDisplay } from "@/lib/phone"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  BadgeCheckIcon,
  Calendar02Icon,
  Call02Icon,
  HeartIcon,
  Location01Icon,
  Mail01Icon,
  Notebook02Icon,
  RulerIcon,
  ShoppingBag01Icon,
} from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "My account" }

/**
 * Account overview (Step 4 shell). Everything shown is real DB data; the
 * orders / measurements / addresses sections get their own routes in
 * Steps 8 and 10.
 */
export default async function AccountPage() {
  const sessionUser = await requireUser("/account")

  const user = await db.user.findUniqueOrThrow({
    where: { id: sessionUser.id },
    select: {
      name: true,
      email: true,
      phone: true,
      roles: true,
      createdAt: true,
      _count: {
        select: {
          ordersAsCustomer: true,
          measurements: true,
          addresses: true,
          favorites: true,
          customRequests: { where: { status: "OPEN" } },
        },
      },
    },
  })

  const joined = new Intl.DateTimeFormat("en-NG", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(user.createdAt)

  const stats = [
    {
      icon: ShoppingBag01Icon,
      label: "Orders placed",
      value: String(user._count.ordersAsCustomer),
      href: "/account/orders",
    },
    {
      icon: RulerIcon,
      label: "Measurement profiles",
      value: String(user._count.measurements),
      href: "/account/measurements",
    },
    {
      icon: HeartIcon,
      label: "Saved tailors & services",
      value: String(user._count.favorites),
      href: "/account/saved",
    },
    {
      icon: Notebook02Icon,
      label: "Open briefs",
      value: String(user._count.customRequests),
      href: "/requests",
    },
    {
      icon: Location01Icon,
      label: "Delivery addresses",
      value: String(user._count.addresses),
      href: "/account/addresses",
    },
  ]

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">
          Hello{user.name ? `, ${user.name.split(" ")[0]}` : ""}
        </h1>
        <p className="text-body text-muted-foreground">
          This is your customer home base. Orders and measurements land here as
          the marketplace grows.
        </p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Profile</CardTitle>
          <CardDescription>How the platform sees you.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="flex items-center gap-2 text-body">
            <HugeiconsIcon icon={Call02Icon} className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="tabular-nums">
              {user.phone ? formatPhoneForDisplay(user.phone) : "No phone on file"}
            </span>
          </p>
          <p className="flex items-center gap-2 text-body">
            <HugeiconsIcon icon={Mail01Icon} className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {user.email ?? (
              <span className="text-muted-foreground">
                No email yet — you can add one in settings (coming with Step 8)
              </span>
            )}
          </p>
          <p className="flex items-center gap-2 text-body">
            <HugeiconsIcon icon={BadgeCheckIcon} className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            Roles: {(user.roles as string[]).join(", ").toLowerCase()}
          </p>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => {
          const body = (
            <CardContent className="flex flex-col gap-1 p-5">
              <HugeiconsIcon icon={stat.icon} className="size-4 text-muted-foreground" aria-hidden="true" />
              <p className="text-h3 font-display tabular-nums">{stat.value}</p>
              <p className="text-small text-muted-foreground">{stat.label}</p>
            </CardContent>
          )
          return stat.href ? (
            <Link key={stat.label} href={stat.href} className="rounded-xl transition-colors duration-150 ease-out hoverfine:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              <Card className="h-full">{body}</Card>
            </Link>
          ) : (
            <Card key={stat.label}>{body}</Card>
          )
        })}
      </div>

      <p className="flex items-center gap-2 text-small text-muted-foreground">
        <HugeiconsIcon icon={Calendar02Icon} className="size-4 shrink-0" aria-hidden="true" />
        Member since {joined} · orders, measurements, addresses and saved
        tailors each have their own page now.
      </p>
    </div>
  )
}
