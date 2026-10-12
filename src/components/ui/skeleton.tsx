import { cn } from "@/lib/utils"

/**
 * Skeleton — Section 9 spec: subtle shimmer (`.skeleton` in globals.css),
 * reduced-motion safe (the sweep disappears, the surface stays). Reserve
 * real aspect ratios via `aspect-*` / fixed sizes to avoid layout shift.
 */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("skeleton h-4 w-full", className)}
      aria-hidden="true"
      {...props}
    />
  )
}

export { Skeleton }
