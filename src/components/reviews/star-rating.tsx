"use client"

/**
 * Star rating primitives (Step 12, spec Section 9 "Rating input"):
 * stars with press scale; keyboard arrow navigation; NO animation on
 * keyboard changes.
 *
 * Motion compliance:
 * - press scale = `transition-transform` only (160ms-ish, transform
 *   property only — never transition-all)
 * - the fill swap is an instant class change in every input modality
 *   (keyboard arrows, mouse, touch): the star color has NO transition,
 *   so keyboard-driven selection changes are visibly instant, matching
 *   the data-keyboard rule the tabs follow
 * - real radio inputs keep native ARIA semantics: a fieldset + legend +
 *   radiogroup where arrows move and check, Space re-confirms, and
 *   screen readers announce "n of 5"
 */
import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { StarIcon } from "@hugeicons/core-free-icons"
/** Read-only stars (storefront cards, review cards, summaries). */
export function StarRating({
  value,
  size = "sm",
  className = "",
}: {
  value: number // 0..5, halves round up visually
  size?: "sm" | "md" | "lg"
  className?: string
}) {
  const dim = size === "lg" ? "size-6" : size === "md" ? "size-5" : "size-4"
  return (
    <span
      className={`flex items-center gap-0.5 ${className}`}
      role="img"
      aria-label={`${value.toFixed(1)} out of 5 stars`}
    >
      {Array.from({ length: 5 }).map((_, i) => (
        <HugeiconsIcon icon={StarIcon}
          key={i}
          aria-hidden="true"
          className={`${dim} ${i < Math.round(value) ? "fill-warning text-warning" : "text-border"}`}
        />
      ))}
    </span>
  )
}

/**
 * Accessible rating input. Controlled: value 0 (nothing picked) … 5.
 * One shared radio-group name per form section keeps groups independent.
 */
export function StarRatingInput({
  name,
  label,
  value,
  onChange,
  size = "md",
}: {
  name: string
  label: string
  value: number
  onChange: (next: number) => void
  size?: "md" | "lg"
}) {
  const dim = size === "lg" ? "size-8" : "size-7"
  return (
    <fieldset className="inline-flex flex-col gap-1">
      <legend className="sr-only">{label}</legend>
      <div className="flex items-center gap-1" role="radiogroup" aria-label={label}>
        {[1, 2, 3, 4, 5].map((n) => {
          const filled = value >= n
          return (
            <label
              key={n}
              // Press scale only — transform-only transition; the color
              // swap below stays instant for every input modality.
              className="pressable-star cursor-pointer rounded-sm transition-transform duration-150 ease-out active:scale-90 hoverfine:hover:scale-110 focus-within:rounded-sm"
              data-filled={filled ? "true" : "false"}
            >
              <input
                type="radio"
                name={name}
                value={n}
                checked={value === n}
                onChange={() => onChange(n)}
                className="peer sr-only"
                aria-label={`${n} star${n === 1 ? "" : "s"}`}
              />
              <HugeiconsIcon icon={StarIcon}
                aria-hidden="true"
                className={`${dim} ${
                  filled
                    ? "fill-warning text-warning"
                    : "text-muted-foreground hoverfine:hover:text-warning"
                } peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent`}
              />
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
