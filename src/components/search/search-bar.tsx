"use client"

import * as React from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { HugeiconsIcon } from "@hugeicons/react"
import { ArrowRight02Icon, ScissorsIcon, Search01Icon, Store01Icon, Tag01Icon } from "@hugeicons/core-free-icons"

type Suggestion = {
  kind: "tailor" | "service" | "category"
  label: string
  href: string
  detail: string
}

const KIND_ICON = {
  tailor: Store01Icon,
  service: ScissorsIcon,
  category: Tag01Icon,
} as const

/**
 * Search bar with autosuggest (spec 11: "autosuggest dropdown with
 * instant keyboard navigation (no animation on arrow movement)").
 *
 * The dropdown itself fades in over 150ms ease-out; moving the active
 * item with the arrow keys is an instant background swap — never
 * animated. Fully keyboard operable (combobox pattern) and debounced.
 */
export function SearchBar({
  initialQ = "",
  variant = "hero",
  className,
}: {
  initialQ?: string
  variant?: "hero" | "page"
  className?: string
}) {
  const router = useRouter()
  const [value, setValue] = React.useState(initialQ)
  const [suggestions, setSuggestions] = React.useState<Suggestion[]>([])
  const [open, setOpen] = React.useState(false)
  const [active, setActive] = React.useState(-1)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const debounce = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // Suggestions only open for typed input — never for the initial value
  // hydrated from the URL on /search arrival.
  const interacted = React.useRef(false)

  React.useEffect(() => () => clearTimeout(debounce.current), [])

  // Fetch suggestions (debounced 150ms, min 2 chars).
  React.useEffect(() => {
    clearTimeout(debounce.current)
    const q = value.trim()
    if (q.length < 2) {
      setSuggestions([])
      setOpen(false)
      return
    }
    debounce.current = setTimeout(() => {
      fetch(`/api/search/suggest?q=${encodeURIComponent(q)}`)
        .then((r) => (r.ok ? r.json() : { suggestions: [] }))
        .then((data: { suggestions?: Suggestion[] }) => {
          setSuggestions(data.suggestions ?? [])
          setActive(-1)
          if (interacted.current) setOpen(true)
        })
        .catch(() => {})
    }, 150)
  }, [value])

  // Close on outside pointer.
  React.useEffect(() => {
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", onPointer)
    return () => document.removeEventListener("pointerdown", onPointer)
  }, [])

  const go = (href: string) => {
    setOpen(false)
    router.push(href)
  }

  const submitQuery = () => {
    const q = value.trim()
    if (!q) return
    go(`/search?q=${encodeURIComponent(q)}`)
  }

  // items = suggestions + the implicit "see all results" row.
  const rowCount = suggestions.length + (value.trim().length >= 2 ? 1 : 0)

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (open) {
        setOpen(false)
        e.preventDefault()
      }
      return
    }
    if (!open || rowCount === 0) {
      if (e.key === "Enter") submitQuery()
      return
    }
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault()
        setOpen(true)
        setActive((i) => (i + 1) % rowCount)
        break
      case "ArrowUp":
        e.preventDefault()
        setActive((i) => (i <= 0 ? rowCount - 1 : i - 1))
        break
      case "Home":
        e.preventDefault()
        setActive(0)
        break
      case "End":
        e.preventDefault()
        setActive(rowCount - 1)
        break
      case "Enter": {
        e.preventDefault()
        if (active >= 0 && active < suggestions.length) go(suggestions[active].href)
        else submitQuery()
        break
      }
    }
  }

  const showAll = value.trim().length >= 2
  const listId = React.useId()

  return (
    <div ref={rootRef} className={cn("relative w-full", className)}>
      <form
        role="search"
        aria-label="Find a tailor or service"
        className={cn(
          "flex w-full flex-col gap-3",
          variant === "hero" ? "max-w-xl sm:flex-row" : "sm:flex-row",
        )}
        onSubmit={(e) => {
          e.preventDefault()
          submitQuery()
        }}
      >
        <div className="relative flex-1">
          <HugeiconsIcon icon={Search01Icon}
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={inputRef}
            type="search"
            value={value}
            onChange={(e) => {
              interacted.current = true
              setValue(e.target.value)
            }}
            onKeyDown={onKeyDown}
            onFocus={() => {
              if (suggestions.length > 0) setOpen(true)
            }}
            placeholder={
              variant === "hero"
                ? "Try “ankara dress”, “suit”, “alterations”…"
                : "Search tailors, services, categories…"
            }
            aria-label={variant === "hero" ? "What do you need made?" : "Search"}
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={
              open && active >= 0 && active < suggestions.length
                ? `${listId}-opt-${active}`
                : showAll && open && active === rowCount - 1
                  ? `${listId}-opt-all`
                  : undefined
            }
            role="combobox"
            autoComplete="off"
            className="pl-10"
          />
        </div>
        <Button type="submit" size="lg" className="sm:w-auto">
          Find a tailor
        </Button>
      </form>

      {open && rowCount > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Search suggestions"
          className="animate-suggest absolute top-full left-0 z-40 mt-2 w-full overflow-hidden rounded-lg border border-border bg-surface shadow-lg"
        >
          {suggestions.map((s, i) => {
            const Icon = KIND_ICON[s.kind]
            return (
              <li
                key={`${s.kind}-${s.href}`}
                id={`${listId}-opt-${i}`}
                role="option"
                aria-selected={active === i}
              >
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(s.href)}
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-2.5 text-left text-small",
                    active === i ? "bg-surface-2" : "bg-transparent",
                  )}
                >
                  <HugeiconsIcon icon={Icon} className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-foreground">{s.label}</span>
                    <span className="block truncate text-muted-foreground">{s.detail}</span>
                  </span>
                </button>
              </li>
            )
          })}
          {showAll && (
            <li id={`${listId}-opt-all`} role="option" aria-selected={active === rowCount - 1}>
              <button
                type="button"
                tabIndex={-1}
                onMouseEnter={() => setActive(rowCount - 1)}
                onClick={submitQuery}
                className={cn(
                  "flex w-full items-center gap-3 border-t border-border px-4 py-2.5 text-left text-small font-medium",
                  active === rowCount - 1 ? "bg-surface-2 text-foreground" : "text-accent-text",
                )}
              >
                <HugeiconsIcon icon={ArrowRight02Icon} className="size-4 shrink-0" aria-hidden="true" />
                See all results for “{value.trim()}”
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
