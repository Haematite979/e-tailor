import * as React from "react"

import { cn } from "@/lib/utils"

/**
 * Input — Section 9 spec:
 * - 44px tall, visible border, token styling
 * - focus: ring via box-shadow + border color (exact properties only)
 * - aria-invalid state styled for inline validation
 * - `inputMode` / `autoComplete` pass through as native attributes
 */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex h-11 w-full min-w-0 rounded-md border border-input bg-surface px-3.5 py-1 text-base text-foreground",
        "shadow-sm outline-none",
        "transition-[border-color,box-shadow] duration-150 ease-out",
        "placeholder:text-muted-foreground",
        "focus-visible:border-accent focus-visible:ring-accent/25 focus-visible:ring-[3px]",
        "aria-invalid:border-danger aria-invalid:ring-danger/20 aria-invalid:ring-[3px]",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "file:inline-flex file:h-9 file:border-0 file:bg-transparent file:text-small file:font-medium",
        className,
      )}
      {...props}
    />
  )
}

export { Input }
