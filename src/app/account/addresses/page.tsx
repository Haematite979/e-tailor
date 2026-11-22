import type { Metadata } from "next"
import Link from "next/link"
import { AddressBook } from "@/components/account/address-book"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/rbac"
import { HugeiconsIcon } from "@hugeicons/react"
import { Location01Icon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = { title: "Addresses" }

/**
 * Address book (Step 8, spec 3.10). Delivery addresses with optional
 * map pins, one exclusive default. Orders keep working after an address
 * is deleted (FK is SetNull); the checkout asks again when needed.
 */
export default async function AddressesPage() {
  const user = await requireUser("/account/addresses")

  const addresses = await db.address.findMany({
    where: { userId: user.id },
    // Address has no timestamps in the spec sketch — deterministic order.
    orderBy: [{ isDefault: "desc" }, { line1: "asc" }],
    select: {
      id: true,
      line1: true,
      city: true,
      state: true,
      lat: true,
      lng: true,
      phone: true,
      isDefault: true,
    },
  })

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Addresses</h1>
        <p className="text-body text-muted-foreground">
          Where finished work should be delivered. The map pin makes the
          last mile easier — drop it once, reuse it at every checkout.
        </p>
      </header>
      <AddressBook
        addresses={addresses.map((a) => ({
          ...a,
          phone: a.phone ?? "",
        }))}
      />
      <p className="flex items-center gap-2 text-small text-muted-foreground">
        <HugeiconsIcon icon={Location01Icon} className="size-4 shrink-0" aria-hidden="true" />
        Pins use OpenStreetMap — no account needed. Need a measurement
        profile too?{" "}
        <Link
          href="/account/measurements"
          className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Manage measurements
        </Link>
      </p>
    </div>
  )
}
