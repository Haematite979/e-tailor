"use client"

/**
 * Storefront portfolio grid (Step 6): items with a beforeImage render the
 * clip-path comparison slider (Section 8); plain items open the lightbox
 * from their own origin rect. Section 8's inset reveal on scroll is
 * intentionally NOT applied here — the grid is the storefront's main
 * content, not a below-fold decoration, and hover-lift cards already
 * carry the interaction model.
 */
import * as React from "react"
import dynamic from "next/dynamic"
import Image from "next/image"

import { BeforeAfter } from "@/components/storefront/before-after"
import type { StorefrontPortfolioItem } from "@/lib/listings"

const Lightbox = dynamic(() => import("@/components/storefront/lightbox").then((m) => m.Lightbox), {
  ssr: false,
})

export function PortfolioGrid({ items }: { items: StorefrontPortfolioItem[] }) {
  const [openAt, setOpenAt] = React.useState<{ index: number; rect: DOMRect } | null>(null)
  const plain = items.filter((item) => !item.beforeImage)

  return (
    <>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item, i) => (
          <li key={item.id} className="flex flex-col gap-2">
            {item.beforeImage ? (
              <BeforeAfter
                before={item.beforeImage}
                after={item.image}
                alt={item.caption ?? "Tailor's work"}
              />
            ) : (
              <button
                type="button"
                onClick={(e) =>
                  setOpenAt({
                    index: plain.indexOf(item),
                    rect: e.currentTarget.getBoundingClientRect(),
                  })
                }
                aria-label={item.caption ? `Open photo: ${item.caption}` : "Open photo"}
                className="pressable relative aspect-[4/3] w-full overflow-hidden rounded-md border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <Image
                  src={item.image}
                  alt={item.caption ?? "Tailor's work"}
                  fill
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                  className="object-cover"
                  loading={i < 3 ? "eager" : "lazy"}
                  priority={i === 0}
                />
              </button>
            )}
            {item.caption ? (
              <p className="text-small text-muted-foreground">{item.caption}</p>
            ) : null}
          </li>
        ))}
      </ul>

      {openAt ? (
        <Lightbox
          images={plain.map((item) => ({
            url: item.image,
            alt: item.caption ?? "Tailor's work",
          }))}
          index={Math.max(0, openAt.index)}
          originRect={openAt.rect}
          onClose={() => setOpenAt(null)}
        />
      ) : null}
    </>
  )
}
