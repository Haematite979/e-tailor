"use client"

import * as React from "react"
import Image from "next/image"
import Link from "next/link"
import { getRecent, pushRecent, type RecentEntry } from "@/lib/recently-viewed"
import { HugeiconsIcon } from "@hugeicons/react"
import { HistoryIcon, Store01Icon } from "@hugeicons/core-free-icons"

/**
 * Records a storefront/service visit into "recently viewed" (spec 3.3).
 * Mount once per public detail page; fires on mount only.
 */
export function RecordView({ entry }: { entry: Omit<RecentEntry, "at"> }) {
  const serialised = JSON.stringify(entry)
  React.useEffect(() => {
    pushRecent(JSON.parse(serialised))
  }, [serialised])
  return null
}

/**
 * "Recently viewed" strip for the homepage. Client-only: renders nothing
 * during SSR (localStorage isn't available) and appears after mount, so
 * there is never a hydration mismatch.
 */
export function RecentlyViewedStrip() {
  const [entries, setEntries] = React.useState<RecentEntry[] | null>(null)

  React.useEffect(() => {
    setEntries(getRecent())
  }, [])

  if (entries === null || entries.length === 0) return null

  return (
    <section aria-labelledby="recent-heading" className="border-b border-border">
      <div className="mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6">
        <h2
          id="recent-heading"
          className="mb-4 flex items-center gap-2 font-display text-h2 font-semibold text-foreground"
        >
          <HugeiconsIcon icon={HistoryIcon} className="size-5 text-muted-foreground" aria-hidden="true" />
          Recently viewed
        </h2>
        <ul className="flex snap-x gap-4 overflow-x-auto pb-1">
          {entries.map((e) => (
            <li key={`${e.kind}-${e.slug}`} className="w-44 shrink-0 snap-start">
              <Link
                href={e.kind === "tailor" ? `/tailors/${e.slug}` : `/services/${e.slug}`}
                className="pressable block overflow-hidden rounded-lg border border-border bg-surface shadow-sm hoverfine:border-accent/40"
              >
                <span className="relative block aspect-[4/3] w-full">
                  <Image
                    src={e.image}
                    alt={e.title}
                    fill
                    sizes="176px"
                    className="object-cover"
                  />
                </span>
                <span className="flex items-start gap-1.5 p-3 text-small font-medium text-foreground">
                  {e.kind === "tailor" && (
                    <HugeiconsIcon icon={Store01Icon} className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span className="line-clamp-2">{e.title}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
