"use client"

import * as React from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { buildSearchUrl } from "@/lib/search-params"
import {
  EMPTY_FILTERS,
  FilterForm,
  filtersToUrl,
  type FilterCategory,
  type FilterState,
} from "@/components/search/filter-form"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, SlidersHorizontalIcon } from "@hugeicons/core-free-icons"

/* ------------------------------------------------------------------ */
/* Navigation context — every control navigates through one door       */
/* ------------------------------------------------------------------ */

const SearchNavContext = React.createContext<{
  navigate: (url: string) => void
  isPending: boolean
}>({ navigate: () => {}, isPending: false })

export function useSearchNav() {
  return React.useContext(SearchNavContext)
}

/**
 * Client shell for /search. Owns navigation (startTransition so the old
 * results stay mounted at reduced opacity while the new page renders —
 * spec 11 "results update without full-page flash") and renders the
 * toolbar, desktop sidebar, mobile drawer and load-more around the
 * server-rendered results passed as children.
 */
export function SearchControls({
  categories,
  total,
  children,
}: {
  categories: FilterCategory[]
  total: number
  children: React.ReactNode
}) {
  const router = useRouter()
  const params = useSearchParams()
  const [isPending, startTransition] = React.useTransition()

  const navigate = React.useCallback(
    (url: string) => {
      startTransition(() => {
        router.push(url, { scroll: false })
      })
    },
    [router],
  )

  const nav = React.useMemo(() => ({ navigate, isPending }), [navigate, isPending])

  return (
    <SearchNavContext.Provider value={nav}>
      <div className="flex gap-8">
        <aside className="hidden w-64 shrink-0 lg:block" aria-label="Filters">
          <div className="sticky top-24 flex max-h-[calc(100vh-7rem)] flex-col gap-4 overflow-y-auto pb-4">
            <DesktopFilters categories={categories} />
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          <Toolbar categories={categories} total={total} />
          <div
            className={cn(
              "mt-6 transition-opacity duration-150 ease-out",
              isPending && "pointer-events-none opacity-50",
            )}
            aria-busy={isPending}
          >
            {children}
          </div>
        </div>
      </div>
    </SearchNavContext.Provider>
  )
}

/* ------------------------------------------------------------------ */
/* Desktop filters — instant apply (debounced for typed inputs)        */
/* ------------------------------------------------------------------ */

function stateFromParams(params: URLSearchParams): FilterState {
  return {
    cat: params.get("cat") ?? "",
    pmin: params.get("pmin") ?? "",
    pmax: params.get("pmax") ?? "",
    rating: params.get("rating") ?? "",
    lat: params.get("lat") ?? "",
    lng: params.get("lng") ?? "",
    loc: params.get("loc") ?? "",
    km: params.get("km") ?? "",
    days: params.get("days") ?? "",
    verified: params.get("verified") === "1",
    avail: params.get("avail") !== "0",
  }
}

function DesktopFilters({ categories }: { categories: FilterCategory[] }) {
  const params = useSearchParams()
  const { navigate } = useSearchNav()
  const [state, setState] = React.useState<FilterState>(() => stateFromParams(params))
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  // URL is the source of truth — resync when navigation changes it
  // (e.g. a chip removed from the toolbar).
  React.useEffect(() => {
    setState(stateFromParams(params))
  }, [params])

  React.useEffect(() => () => clearTimeout(timer.current), [])

  const apply = (next: FilterState) => {
    // Debounce so typing into the price inputs doesn't fire per keystroke.
    clearTimeout(timer.current)
    timer.current = setTimeout(() => navigate(filtersToUrl(next, params)), 250)
  }

  const active = JSON.stringify(state) !== JSON.stringify(EMPTY_FILTERS)

  return (
    <div className="rounded-lg border border-border bg-surface p-5 shadow-sm">
      <div className="mb-5 flex items-center justify-between">
        <h2 className="font-display text-h3 font-semibold text-foreground">Filters</h2>
        {active && (
          <button
            type="button"
            onClick={() => navigate(filtersToUrl(EMPTY_FILTERS, params))}
            className="min-h-11 rounded-full px-3 text-small font-medium text-accent-text hoverfine:bg-surface-2"
          >
            Clear all
          </button>
        )}
      </div>
      <FilterForm categories={categories} state={state} onChange={setState} onApply={apply} />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Mobile filters — Vaul drawer with staged state + live count         */
/* ------------------------------------------------------------------ */

function MobileFilters({ categories }: { categories: FilterCategory[] }) {
  const params = useSearchParams()
  const { navigate } = useSearchNav()
  const [state, setState] = React.useState<FilterState>(() => stateFromParams(params))
  const [count, setCount] = React.useState<number | null>(null)
  const [open, setOpen] = React.useState(false)
  const debounce = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  React.useEffect(() => () => clearTimeout(debounce.current), [])

  // Fresh staging state every time the drawer opens.
  React.useEffect(() => {
    if (open) {
      setState(stateFromParams(params))
      setCount(null)
    }
  }, [open, params])

  // Live "Show N results" preview (debounced) — counts what applying the
  // staged filters WOULD show, including the active query.
  React.useEffect(() => {
    if (!open) return
    clearTimeout(debounce.current)
    debounce.current = setTimeout(() => {
      const url = filtersToUrl(state, params)
      const qs = url === "/search" ? "" : url.replace("/search", "")
      fetch(`/api/search/preview-count${qs}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { total?: number } | null) => {
          if (data && typeof data.total === "number") setCount(data.total)
        })
        .catch(() => {})
    }, 250)
  }, [open, state, params])

  const apply = () => {
    navigate(filtersToUrl(state, params))
    setOpen(false)
  }

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>
        <Button variant="secondary" className="lg:hidden">
          <HugeiconsIcon icon={SlidersHorizontalIcon} aria-hidden="true" />
          Filters
        </Button>
      </DrawerTrigger>
      <DrawerContent>
        <div className="mx-auto w-full max-w-lg">
          <DrawerHeader className="px-4">
            <DrawerTitle>Filters</DrawerTitle>
            <DrawerDescription>Narrow down tailors and services</DrawerDescription>
          </DrawerHeader>
          <div className="max-h-[65vh] overflow-y-auto px-4 pb-4">
            <FilterForm categories={categories} state={state} onChange={setState} />
          </div>
          <DrawerFooter className="flex-row items-center gap-3 border-t border-border px-4">
            <DrawerClose asChild>
              <Button variant="ghost" className="flex-1">
                Cancel
              </Button>
            </DrawerClose>
            <Button onClick={apply} className="flex-[2]">
              {count === null ? "Show results" : `Show ${count} result${count === 1 ? "" : "s"}`}
            </Button>
          </DrawerFooter>
        </div>
      </DrawerContent>
    </Drawer>
  )
}

/* ------------------------------------------------------------------ */
/* Toolbar — count, active filter chips, sort, mobile filter trigger   */
/* ------------------------------------------------------------------ */

const SORT_LABELS = [
  { value: "relevance", label: "Best match" },
  { value: "rating", label: "Top rated" },
  { value: "price", label: "Price: low to high" },
  { value: "nearest", label: "Nearest" },
  { value: "fastest", label: "Fastest turnaround" },
] as const

function Toolbar({ categories, total }: { categories: FilterCategory[]; total: number }) {
  const params = useSearchParams()
  const { navigate } = useSearchNav()

  const sort = params.get("sort") ?? (params.get("q") ? "relevance" : "rating")
  const hasNear = params.get("lat") !== null

  const chips: { label: string; remove: () => void }[] = []
  const cat = params.get("cat")
  const catName = categories.find((c) => c.slug === cat)?.name
  if (catName) chips.push({ label: catName, remove: () => removeParam("cat") })
  const pmin = params.get("pmin")
  const pmax = params.get("pmax")
  if (pmin || pmax)
    chips.push({
      label: `₦${Number(pmin ?? 0).toLocaleString("en-NG")} – ${pmax ? `₦${Number(pmax).toLocaleString("en-NG")}` : "any"}`,
      remove: () => removeParam("pmin", "pmax"),
    })
  const rating = params.get("rating")
  if (rating) chips.push({ label: `${rating}+ stars`, remove: () => removeParam("rating") })
  const km = params.get("km")
  if (km)
    chips.push({
      label: `Within ${km} km${params.get("loc") ? ` of ${params.get("loc")}` : ""}`,
      remove: () => removeParam("km", "lat", "lng", "loc"),
    })
  const days = params.get("days")
  if (days) chips.push({ label: `≤ ${days} days`, remove: () => removeParam("days") })
  if (params.get("verified") === "1")
    chips.push({ label: "Verified only", remove: () => removeParam("verified") })

  function removeParam(...keys: string[]) {
    const next = new URLSearchParams(params.toString())
    for (const k of keys) next.delete(k)
    next.delete("show") // fresh count after filter change
    const qs = next.toString()
    navigate(qs ? `/search?${qs}` : "/search")
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-small text-muted-foreground" aria-live="polite">
          <span className="tnum font-semibold text-foreground">{total}</span> tailor
          {total === 1 ? "" : "s"}
          {params.get("q") ? (
            <>
              {" "}matching “<span className="font-medium text-foreground">{params.get("q")}</span>”
            </>
          ) : null}
        </p>
        <div className="flex items-center gap-2">
          <MobileFilters categories={categories} />
          <div className="flex items-center gap-2">
            <span className="hidden text-small text-muted-foreground sm:inline">Sort</span>
            <Select
              value={sort}
              onValueChange={(value) => {
                const next = new URLSearchParams(params.toString())
                next.set("sort", value)
                next.delete("show")
                navigate(`/search?${next.toString()}`)
              }}
            >
              <SelectTrigger className="h-11 w-[10.5rem] sm:w-52" aria-label="Sort results">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SORT_LABELS.map((s) => (
                  <SelectItem key={s.value} value={s.value} disabled={s.value === "nearest" && !hasNear}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>
      {chips.length > 0 && (
        <ul className="flex flex-wrap items-center gap-2">
          {chips.map((chip) => (
            <li key={chip.label}>
              <button
                type="button"
                onClick={chip.remove}
                className="pressable inline-flex h-9 items-center gap-1.5 rounded-full border border-border bg-surface-2 px-3 text-small text-foreground hoverfine:bg-surface"
                aria-label={`Remove filter: ${chip.label}`}
              >
                {chip.label}
                <HugeiconsIcon icon={Cancel01Icon} className="size-3.5 text-muted-foreground" aria-hidden="true" />
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              onClick={() => navigate(buildSearchUrl({ q: params.get("q") ?? undefined }))}
              className="min-h-9 px-2 text-small font-medium text-accent-text hoverfine:underline"
            >
              Clear all
            </button>
          </li>
        </ul>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Load more (spec 10: "load more" fallback for infinite scroll)       */
/* ------------------------------------------------------------------ */

export function LoadMore({ showing, total }: { showing: number; total: number }) {
  const params = useSearchParams()
  const { navigate, isPending } = useSearchNav()
  if (showing >= total) return null

  const nextShow = Math.min(showing + 12, 48)
  const next = new URLSearchParams(params.toString())
  next.set("show", String(nextShow))

  return (
    <div className="mt-8 flex justify-center">
      <Button
        variant="secondary"
        size="lg"
        disabled={isPending}
        onClick={() => navigate(`/search?${next.toString()}`)}
      >
        Show more tailors ({total - showing} left)
      </Button>
    </div>
  )
}
