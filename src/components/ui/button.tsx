import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/**
 * Button — Section 9 spec + D-056 re-skin:
 * - variants: primary / secondary / ghost / destructive
 * - sizes sm/md/lg with ≥44px tap targets (md default)
 * - pill-shaped (Spotify signature), press feedback `scale(0.97)` via
 *   `.pressable` (160ms ease-out)
 * - hover states gated to hover-capable devices (`hoverfine:`); brand
 *   brightens on hover (accent-strong), secondary/ghost take the
 *   surface-hover gray
 * - loading swaps spinner with label via blur crossfade — width never jumps
 */

const buttonVariants = cva(
  [
    "pressable shrink-0 select-none",
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full",
    "text-small font-semibold",
    "disabled:pointer-events-none disabled:opacity-50",
    /* No unconditional outline-none — it out-specified the global
       :focus-visible ring and suppressed the keyboard indicator on every
       Button (found by the Step 16 keyboard journey). */
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
    "[&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0",
  ].join(" "),
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-foreground shadow-sm hoverfine:bg-accent-strong",
        secondary:
          "border border-transparent bg-surface-2 text-foreground shadow-sm hoverfine:bg-surface-hover",
        ghost: "text-foreground hoverfine:bg-surface-hover",
        destructive:
          "bg-destructive text-destructive-foreground shadow-sm hoverfine:brightness-110",
      },
      size: {
        sm: "h-9 gap-1.5 px-3 has-[>svg]:px-2.5",
        md: "h-11 px-5 has-[>svg]:px-4",
        lg: "h-12 px-6 text-base has-[>svg]:px-5",
        icon: "size-11",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
)

function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  disabled,
  children,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    /** Shows a spinner in place of the label (blur crossfade, no width jump). */
    loading?: boolean
  }) {
  const Comp = asChild ? Slot : "button"

  return (
    <Comp
      data-slot="button"
      data-loading={loading ? "true" : undefined}
      aria-busy={loading || undefined}
      disabled={asChild ? undefined : disabled || loading}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    >
      {loading ? (
        <>
          <span className="btn-stack">
            <span className="btn-label" aria-hidden="true">
              {children}
            </span>
            <span className="btn-spinner" role="status" aria-label="Loading">
              <span className="spinner" />
            </span>
          </span>
          <span className="sr-only">{children}</span>
        </>
      ) : (
        children
      )}
    </Comp>
  )
}

export { Button, buttonVariants }
