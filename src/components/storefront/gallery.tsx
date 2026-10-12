"use client"

/**
 * Service photo gallery (Step 6, Section 9): main image + thumbnail strip;
 * the lightbox is dynamically imported (Section 10) and opens from the
 * clicked thumbnail's origin rect. Thumbnails are real buttons with
 * aria-current; the active thumb gets a token ring, no animation.
 */
import * as React from "react"
import dynamic from "next/dynamic"
import Image from "next/image"

import { cn } from "@/lib/utils"

const Lightbox = dynamic(() => import("@/components/storefront/lightbox").then((m) => m.Lightbox), {
  ssr: false,
})

export function Gallery({ images, title }: { images: string[]; title: string }) {
  const [active, setActive] = React.useState(0)
  const [openAt, setOpenAt] = React.useState<{ index: number; rect: DOMRect } | null>(null)
  const mainRef = React.useRef<HTMLButtonElement | null>(null)

  if (images.length === 0) {
    return (
      <div className="flex aspect-[4/3] w-full items-center justify-center rounded-lg border border-dashed border-border bg-surface-2 text-small text-muted-foreground">
        Photos coming soon
      </div>
    )
  }

  function openFromRect(index: number, rect: DOMRect) {
    setOpenAt({ index, rect })
  }

  return (
    <div className="flex flex-col gap-2">
      <button
        ref={mainRef}
        type="button"
        onClick={() => {
          const rect = mainRef.current?.getBoundingClientRect()
          if (rect) openFromRect(active, rect)
        }}
        aria-label={`Open photo ${active + 1} of ${images.length} in full view`}
        className="pressable relative aspect-[4/3] w-full overflow-hidden rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <Image
          src={images[active]}
          alt={`${title} — photo ${active + 1}`}
          fill
          priority
          sizes="(max-width: 1024px) 100vw, 60vw"
          className="object-cover"
        />
      </button>

      {images.length > 1 ? (
        <ul className="flex gap-2 overflow-x-auto" aria-label="Photos">
          {images.map((url, i) => (
            <li key={url}>
              <button
                type="button"
                onClick={(e) => {
                  setActive(i)
                  openFromRect(i, e.currentTarget.getBoundingClientRect())
                }}
                aria-label={`Photo ${i + 1} of ${images.length}`}
                aria-current={i === active}
                className={cn(
                  "pressable relative size-[72px] shrink-0 overflow-hidden rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                  i === active ? "border-accent ring-2 ring-accent/40" : "border-border",
                )}
              >
                <Image src={url} alt="" fill sizes="72px" className="object-cover" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {openAt ? (
        <Lightbox
          images={images.map((url, i) => ({ url, alt: `${title} — photo ${i + 1}` }))}
          index={openAt.index}
          originRect={openAt.rect}
          onClose={() => setOpenAt(null)}
        />
      ) : null}
    </div>
  )
}
