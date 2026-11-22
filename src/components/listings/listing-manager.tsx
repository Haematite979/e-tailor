"use client"

/**
 * Studio listings manager (Step 6). Server-rendered data, client
 * interactions: the live/paused toggle and the hold-to-confirm delete
 * (spec Section 8 lists "delete listing" as a hold-to-confirm action).
 * No row-enter animations (Section 9: data tables).
 */
import * as React from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { HoldConfirmButton } from "@/components/hold-confirm-button"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { formatMoney, formatTurnaround } from "@/lib/format"
import { deleteListingAction, toggleListingActiveAction } from "@/app/actions/listings"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon, ExternalLinkIcon, PencilEdit01Icon } from "@hugeicons/core-free-icons"

export type ManagedListing = {
  id: string
  slug: string
  title: string
  categoryName: string
  active: boolean
  fromPriceMinor: number
  turnaroundDays: number
  coverImage: string | null
  photoCount: number
  updatedAt: string
}

export function ListingManager({
  listings,
  studioActive,
}: {
  listings: ManagedListing[]
  studioActive: boolean
}) {
  const router = useRouter()
  const [busy, setBusy] = React.useState<string | null>(null)

  async function toggle(listing: ManagedListing, active: boolean) {
    setBusy(listing.id)
    const res = await toggleListingActiveAction(listing.id, active)
    setBusy(null)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success(active ? "Service is live" : "Service paused")
    router.refresh()
  }

  async function remove(listing: ManagedListing) {
    setBusy(listing.id)
    const res = await deleteListingAction(listing.id)
    setBusy(null)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success(`Deleted “${listing.title}”`)
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-h2">My services</h1>
          <p className="text-small text-muted-foreground">
            {listings.length} service{listings.length === 1 ? "" : "s"} ·{" "}
            {listings.filter((l) => l.active).length} live
          </p>
        </div>
        <Button asChild>
          <Link href="/studio/listings/new">
            <HugeiconsIcon icon={Add01Icon} className="size-4" aria-hidden="true" /> New service
          </Link>
        </Button>
      </div>

      {!studioActive ? (
        <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-small text-muted-foreground" role="status">
          Your studio is still going through verification. Services you publish
          now will appear automatically once the studio is approved.
        </p>
      ) : null}

      {listings.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border bg-surface-2 p-10 text-center">
          <p className="font-display text-h3">No services yet</p>
          <p className="max-w-md text-small text-muted-foreground">
            Create your first service — title, photos, price and turnaround.
            Customers can order it the moment it&apos;s live.
          </p>
          <Button asChild className="mt-2">
            <Link href="/studio/listings/new">
              <HugeiconsIcon icon={Add01Icon} className="size-4" aria-hidden="true" /> Create a service
            </Link>
          </Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {listings.map((listing) => (
            <li
              key={listing.id}
              className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {listing.coverImage ? (
                  <img
                    src={listing.coverImage}
                    alt=""
                    className="size-14 shrink-0 rounded-md border border-border object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex size-14 shrink-0 items-center justify-center rounded-md border border-dashed border-border bg-surface-2 text-xs text-muted-foreground">
                    No photo
                  </div>
                )}
                <div className="flex min-w-0 flex-col">
                  <Link
                    href={`/studio/listings/${listing.id}/edit`}
                    className="truncate font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {listing.title}
                  </Link>
                  <p className="truncate text-small text-muted-foreground">
                    {listing.categoryName} · from{" "}
                    <span className="tnum font-medium text-foreground">
                      {formatMoney(listing.fromPriceMinor)}
                    </span>{" "}
                    · {formatTurnaround(listing.turnaroundDays)}
                  </p>
                  <p className="text-small text-muted-foreground">
                    {listing.photoCount} photo{listing.photoCount === 1 ? "" : "s"} · updated{" "}
                    <time dateTime={listing.updatedAt}>
                      {new Date(listing.updatedAt).toLocaleDateString("en-NG", {
                        day: "numeric",
                        month: "short",
                      })}
                    </time>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 sm:justify-end">
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                    listing.active
                      ? "border-success/30 bg-success/10 text-success"
                      : "border-border bg-surface-2 text-muted-foreground"
                  }`}
                >
                  {listing.active ? "Live" : "Paused"}
                </span>

                <label className="flex items-center gap-2 text-small text-muted-foreground">
                  <span className="sr-only">{`Toggle ${listing.title} live`}</span>
                  <Switch
                    checked={listing.active}
                    disabled={busy === listing.id}
                    onCheckedChange={(checked) => void toggle(listing, checked)}
                    aria-label={`Toggle ${listing.title} live`}
                  />
                </label>

                <Button asChild variant="secondary" size="sm">
                  <Link href={`/studio/listings/${listing.id}/edit`}>
                    <HugeiconsIcon icon={PencilEdit01Icon} className="size-4" aria-hidden="true" /> Edit
                  </Link>
                </Button>

                {listing.active && studioActive ? (
                  <Button asChild variant="ghost" size="sm">
                    <a href={`/services/${listing.slug}`} target="_blank" rel="noreferrer">
                      <HugeiconsIcon icon={ExternalLinkIcon} className="size-4" aria-hidden="true" /> View
                    </a>
                  </Button>
                ) : null}

                <HoldConfirmButton
                  label="Hold to delete"
                  holdLabel="Keep holding to delete this service"
                  confirmLabel="Deleting…"
                  onConfirm={() => void remove(listing)}
                  disabled={busy === listing.id}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
