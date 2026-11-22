"use client"

/**
 * Image lightbox (spec Section 9): opens FROM THE THUMBNAIL ORIGIN — a
 * FLIP transform computed against the clicked thumbnail's bounding rect
 * and played with the Web Animations API (Section 10: programmatic
 * CSS-speed animation; transform/opacity only). Enter 200ms ease-out;
 * exit rides the dialog's 150ms fade. Arrow keys swap images INSTANTLY
 * (keyboard actions are never animated); swipe navigates on touch;
 * ESC + overlay click + close button dismiss; focus is trapped by Radix
 * and returned on close.
 */
import * as React from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, ChevronLeftIcon, ChevronRightIcon } from "@hugeicons/core-free-icons"

export type LightboxImage = { url: string; alt: string }

const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)"

export function Lightbox({
  images,
  index,
  originRect,
  onClose,
}: {
  images: LightboxImage[]
  index: number
  /** Bounding rect of the clicked thumbnail — where the image grows from. */
  originRect: DOMRect | null
  onClose: () => void
}) {
  const [current, setCurrent] = React.useState(index)
  const imgRef = React.useRef<HTMLImageElement | null>(null)
  const touchStartX = React.useRef<number | null>(null)

  const go = React.useCallback(
    (delta: number) => {
      setCurrent((c) => (c + delta + images.length) % images.length)
    },
    [images.length],
  )

  // FLIP enter: measure the laid-out image, animate from the thumbnail.
  React.useEffect(() => {
    const img = imgRef.current
    if (!img || !originRect) return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return

    const target = img.getBoundingClientRect()
    if (target.width === 0 || target.height === 0) return
    const dx = originRect.left + originRect.width / 2 - (target.left + target.width / 2)
    const dy = originRect.top + originRect.height / 2 - (target.top + target.height / 2)
    const scale = Math.max(
      0.05,
      Math.min(
        2,
        Math.max(originRect.width / target.width, originRect.height / target.height),
      ),
    )
    img.animate(
      [
        { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.6 },
        { transform: "translate(0px, 0px) scale(1)", opacity: 1 },
      ],
      { duration: 200, easing: EASE_OUT, composite: "replace" },
    )
  }, [])

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        variant="lightbox"
        showCloseButton={false}
        className="max-w-[min(92vw,1100px)] border-none bg-transparent p-0 shadow-none focus-visible:outline-none"
        onKeyDown={(e) => {
          // Instant swaps — no animation on keyboard navigation (7.2).
          if (e.key === "ArrowLeft") {
            e.preventDefault()
            go(-1)
          } else if (e.key === "ArrowRight") {
            e.preventDefault()
            go(1)
          }
        }}
        onPointerDown={(e) => {
          touchStartX.current = e.clientX
        }}
        onPointerUp={(e) => {
          const start = touchStartX.current
          touchStartX.current = null
          if (start === null) return
          const delta = e.clientX - start
          if (Math.abs(delta) > 40) go(delta < 0 ? 1 : -1)
        }}
      >
        <DialogTitle className="sr-only">
          {images[current]?.alt ?? "Photo viewer"}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Use the arrow keys to move between photos. Escape closes the viewer.
        </DialogDescription>

        <div className="relative flex items-center justify-center">
          <img
            ref={imgRef}
            src={images[current]?.url}
            alt={images[current]?.alt ?? ""}
            className="max-h-[82vh] w-auto max-w-full rounded-md object-contain"
            draggable={false}
          />

          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo viewer"
            className="pressable absolute -top-2 right-0 flex size-11 -translate-y-full items-center justify-center rounded-full bg-surface/95 text-foreground shadow-md sm:-top-3 sm:right-0"
          >
            <HugeiconsIcon icon={Cancel01Icon} className="size-5" aria-hidden="true" />
          </button>

          {images.length > 1 ? (
            <>
              <button
                type="button"
                onClick={() => go(-1)}
                aria-label="Previous photo"
                className="pressable absolute left-2 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-surface/95 text-foreground shadow-md"
              >
                <HugeiconsIcon icon={ChevronLeftIcon} className="size-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => go(1)}
                aria-label="Next photo"
                className="pressable absolute right-2 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-surface/95 text-foreground shadow-md"
              >
                <HugeiconsIcon icon={ChevronRightIcon} className="size-5" aria-hidden="true" />
              </button>
              <p className="tnum absolute -bottom-8 left-1/2 -translate-x-1/2 rounded-full bg-surface/90 px-3 py-1 text-small text-foreground shadow-sm">
                {current + 1} / {images.length}
              </p>
            </>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

export default Lightbox
