import type { Metadata } from "next"
import Image from "next/image"
import Link from "next/link"
import { CartLineControls } from "@/components/cart/cart-line-controls"
import { PageScatter } from "@/components/doodles"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { getCartView, type CartGroup, type CartViewItem } from "@/lib/cart"
import { formatMoney, formatRating } from "@/lib/format"
import { HugeiconsIcon } from "@hugeicons/react"
import { BadgeCheckIcon, Location01Icon, ShieldCheckIcon, ShoppingBag01Icon, StarIcon } from "@hugeicons/core-free-icons"

export const metadata: Metadata = {
  title: "Your cart",
  robots: { index: false, follow: false },
}

/**
 * Cart page (Step 8, spec Section 2): separate carts per tailor. Public
 * — anonymous visitors keep shopping; the checkout button walks them
 * through sign-in first (spec 3.1). All prices are recomputed from the
 * database on every render (src/lib/cart.ts) — the cookie holds
 * references only.
 */
export default async function CartPage() {
  const view = await getCartView()

  if (view.groups.length === 0) {
    return (
      <div className="relative mx-auto flex w-full max-w-[1280px] flex-col items-center gap-5 px-4 py-20 text-center sm:px-6">
        <PageScatter />
        <span className="flex size-16 items-center justify-center rounded-full bg-surface-2 text-muted-foreground">
          <HugeiconsIcon icon={ShoppingBag01Icon} className="size-7" aria-hidden="true" />
        </span>
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-h2">Your cart is empty</h1>
          <p className="text-body text-muted-foreground">
            Browse tailors, pick a service, and it will show up here.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild size="lg">
            <Link href="/search">Browse services</Link>
          </Button>
          <Button asChild size="lg" variant="secondary">
            <Link href="/#tailors">Find a tailor</Link>
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="relative mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 py-10 sm:px-6">
      <PageScatter />
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Your cart</h1>
        <p className="text-body text-muted-foreground">
          Each tailor has a separate cart — check them out one at a time.
        </p>
      </header>

      {view.groups.map((group) => (
        <CartGroupCard key={group.tailor.id} group={group} />
      ))}

      <p className="flex items-start gap-2 text-small text-muted-foreground">
        <HugeiconsIcon icon={ShieldCheckIcon} className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
        Every checkout is escrow-protected — money moves only after you
        approve the finished work.
      </p>
    </div>
  )
}

function CartGroupCard({ group }: { group: CartGroup }) {
  const gone = group.tailor.slug === ""
  return (
    <Card className="overflow-hidden">
      <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
        {/* Tailor header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            {gone ? (
              <p className="font-display text-h3">Unavailable tailor</p>
            ) : (
              <Link
                href={`/tailors/${group.tailor.slug}`}
                className="font-display text-h3 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {group.tailor.businessName}
              </Link>
            )}
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-muted-foreground">
              {group.tailor.ratingCount > 0 ? (
                <span className="flex items-center gap-1">
                  <HugeiconsIcon icon={StarIcon} className="size-3.5 text-warning" aria-hidden="true" />
                  <span className="tnum">
                    {formatRating(group.tailor.ratingAvg)} ({group.tailor.ratingCount})
                  </span>
                </span>
              ) : null}
              {group.tailor.verified ? (
                <span className="flex items-center gap-1">
                  <HugeiconsIcon icon={BadgeCheckIcon} className="size-3.5 text-success" aria-hidden="true" />
                  Verified
                </span>
              ) : null}
              {group.tailor.address ? (
                <span className="flex items-center gap-1">
                  <HugeiconsIcon icon={Location01Icon} className="size-3.5" aria-hidden="true" />
                  {group.tailor.address}
                </span>
              ) : null}
            </p>
          </div>
          {!gone && group.allAvailable && group.items.length > 0 ? (
            <Button asChild>
              <Link href={`/checkout?tailor=${encodeURIComponent(group.tailor.slug)}`}>
                Checkout with {group.tailor.businessName.split(" ")[0]}
              </Link>
            </Button>
          ) : null}
        </div>

        {/* Lines */}
        <ul className="flex flex-col divide-y divide-border">
          {group.items.map((item) => (
            <CartLine key={item.itemId} item={item} />
          ))}
        </ul>

        {/* Group subtotal */}
        <div className="flex items-baseline justify-between gap-3 border-t border-border pt-4">
          <p className="text-small text-muted-foreground">
            Subtotal · {group.items.reduce((n, i) => n + i.qty, 0)} item
            {group.items.reduce((n, i) => n + i.qty, 0) === 1 ? "" : "s"}
          </p>
          <p className="tnum font-display text-h3 font-semibold text-foreground">
            {formatMoney(group.subtotalMinor)}
          </p>
        </div>
      </CardContent>
    </Card>
  )
}

function CartLine({ item }: { item: CartViewItem }) {
  return (
    <li className={`flex flex-col gap-3 py-4 sm:flex-row sm:items-start ${item.available ? "" : "opacity-60"}`}>
      <Link
        href={item.available ? `/services/${item.slug}` : "#"}
        aria-disabled={!item.available}
        className="relative size-20 shrink-0 overflow-hidden rounded-md border border-border bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        tabIndex={item.available ? undefined : -1}
      >
        {item.image ? (
          <Image
            src={item.image}
            alt={item.available ? item.title : ""}
            fill
            sizes="80px"
            className="object-cover"
          />
        ) : (
          <span className="flex size-full items-center justify-center text-small text-muted-foreground">
            {item.available ? "Service" : "—"}
          </span>
        )}
      </Link>

      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {item.available ? (
            <Link
              href={`/services/${item.slug}`}
              className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {item.title}
            </Link>
          ) : (
            <p className="font-medium text-foreground">{item.title}</p>
          )}
          <p className="tnum text-body font-semibold text-foreground">
            {item.available ? formatMoney(item.lineTotalMinor) : "—"}
          </p>
        </div>

        {item.available ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {item.packageName ? <Badge variant="secondary">{item.packageName}</Badge> : null}
            {item.addons.map((a) => (
              <Badge key={a.id} variant="outline">
                {a.name} · +{formatMoney(a.priceMinor)}
              </Badge>
            ))}
            <Badge variant="outline">
              {item.fabricSource === "CUSTOMER" ? "My fabric" : "Tailor's fabric"}
            </Badge>
          </div>
        ) : (
          <p className="text-small text-danger">{item.reason}</p>
        )}

        {item.available && item.notes ? (
          <p className="line-clamp-2 text-small text-muted-foreground">“{item.notes}”</p>
        ) : null}

        {item.available ? (
          <p className="text-small text-muted-foreground">
            {formatMoney(item.unitPriceMinor)} each
          </p>
        ) : null}

        <CartLineControls itemId={item.itemId} qty={item.qty} disabled={!item.available} />
      </div>
    </li>
  )
}
