"use client"

import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { HugeiconsIcon } from "@hugeicons/react"
import { Search01Icon } from "@hugeicons/core-free-icons"

/**
 * Homepage search. The real search experience (typo tolerance, filters,
 * nearby sorting) lands with Step 7 — this wires the form correctly and
 * keeps the demo honest.
 */
export function HeroSearch() {
  return (
    <form
      role="search"
      aria-label="Find a tailor"
      className="flex w-full max-w-xl flex-col gap-3 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault()
        toast("Search is coming in Step 7 — meanwhile, meet our top-rated tailors below.")
      }}
    >
      <div className="relative flex-1">
        <HugeiconsIcon icon={Search01Icon}
          className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          name="q"
          placeholder="Try “ankara dress”, “suit”, “alterations”…"
          aria-label="What do you need made?"
          className="pl-10"
        />
      </div>
      <Button size="lg" className="sm:w-auto">
        Find a tailor
      </Button>
    </form>
  )
}
