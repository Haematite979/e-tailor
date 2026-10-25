import type { Metadata } from "next"
import Link from "next/link"
import { redirect } from "next/navigation"

import { CheckoutWizard } from "@/components/checkout/checkout-wizard"
import { db } from "@/lib/db"
import { getCartView } from "@/lib/cart"
import { PageScatter } from "@/components/doodles"
import { requireUser } from "@/lib/rbac"
import type { MeasurementUnit } from "@/lib/measurements"

export const metadata: Metadata = {
  title: "Checkout",
  robots: { index: false, follow: false },
}

/**
 * Checkout (Step 8, spec Section 2: "/checkout — measurements,
 * fulfilment, payment"). Per-tailor (?tailor=slug) because carts are
 * separate per tailor. Requires sign-in — anonymous visitors bounce to
 * /signin with a callback URL and land right back here (spec 3.1).
 * The payment step itself is Step 9; this build places the order and
 * explains the escrow timeline.
 */
export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ tailor?: string }>
}) {
  const sp = await searchParams
  const tailorSlug = typeof sp.tailor === "string" ? sp.tailor.slice(0, 80) : null
  const callback = `/checkout${tailorSlug ? `?tailor=${encodeURIComponent(tailorSlug)}` : ""}`
  const user = await requireUser(callback)

  const view = await getCartView()
  const group = tailorSlug ? view.groups.find((g) => g.tailor.slug === tailorSlug) : null
  if (!group || !group.allAvailable || group.items.length === 0) {
    redirect("/cart")
  }

  const [profileRows, addressRows] = await Promise.all([
    db.measurementProfile.findMany({
      where: { userId: user.id },
      orderBy: { updatedAt: "desc" },
      select: { id: true, label: true, unit: true, data: true, version: true },
    }),
    db.address.findMany({
      where: { userId: user.id },
      // No timestamps on Address (spec sketch) — default first, then stable.
      orderBy: [{ isDefault: "desc" }, { line1: "asc" }],
      select: {
        id: true,
        line1: true,
        city: true,
        state: true,
        phone: true,
        isDefault: true,
      },
    }),
  ])

  const profiles = profileRows.map((p) => ({
    id: p.id,
    label: p.label,
    unit: (p.unit === "in" ? "in" : "cm") as MeasurementUnit,
    data: (p.data ?? {}) as Record<string, number>,
    version: p.version,
  }))

  const addresses = addressRows.map((a) => ({
    id: a.id,
    line1: a.line1,
    city: a.city,
    state: a.state,
    phone: a.phone ?? "",
    isDefault: a.isDefault,
  }))

  return (
    <div className="relative mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 py-10 sm:px-6">
      <PageScatter />
      <header className="flex flex-col gap-1">
        <p className="text-small text-muted-foreground">
          <Link
            href="/cart"
            className="underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Cart
          </Link>{" "}
          → Checkout
        </p>
        <h1 className="font-display text-h2">
          Checkout — {group.tailor.businessName}
        </h1>
        <p className="text-body text-muted-foreground">
          {group.items.length} service{group.items.length === 1 ? "" : "s"} ·{" "}
          {group.items.reduce((n, i) => n + i.qty, 0)} item
          {group.items.reduce((n, i) => n + i.qty, 0) === 1 ? "" : "s"}
        </p>
      </header>

      <CheckoutWizard group={group} profiles={profiles} addresses={addresses} />
    </div>
  )
}
