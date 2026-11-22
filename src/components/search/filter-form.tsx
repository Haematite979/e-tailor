"use client"

import * as React from "react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { buildSearchUrl } from "@/lib/search-params"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, CrosshairIcon, Location01Icon, Search01Icon } from "@hugeicons/core-free-icons"

export type FilterCategory = { slug: string; name: string; count: number }

/** Filter values as form-friendly strings ("" = unset). */
export type FilterState = {
  cat: string
  pmin: string
  pmax: string
  rating: string
  lat: string
  lng: string
  loc: string
  km: string
  days: string
  verified: boolean
  avail: boolean
}

export const EMPTY_FILTERS: FilterState = {
  cat: "",
  pmin: "",
  pmax: "",
  rating: "",
  lat: "",
  lng: "",
  loc: "",
  km: "",
  days: "",
  verified: false,
  avail: true,
}

const RATING_STEPS = [
  { value: "", label: "Any" },
  { value: "3", label: "3+" },
  { value: "4", label: "4+" },
  { value: "4.5", label: "4.5+" },
]
const KM_STEPS = ["", "5", "10", "25", "50"]
const DAY_STEPS = ["", "3", "7", "14"]

function Chip({
  active,
  children,
  ...props
}: React.ComponentProps<"button"> & { active: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "pressable inline-flex h-11 items-center rounded-full border px-4 text-small font-medium",
        active
          ? "border-accent bg-accent/10 text-accent-text"
          : "border-border bg-surface text-foreground hoverfine:bg-surface-2",
      )}
      {...props}
    >
      {children}
    </button>
  )
}

function Fieldset({ legend, children }: { legend: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-2.5">
      <legend className="text-small font-semibold text-foreground">{legend}</legend>
      {children}
    </fieldset>
  )
}

/**
 * The filter form itself — shared by the desktop sidebar (instant apply,
 * debounced) and the mobile Vaul drawer (staged, applied by the sticky
 * "Show N results" action). Pure controlled form; navigation is the
 * parent's job.
 */
export function FilterForm({
  categories,
  state,
  onChange,
  onApply,
}: {
  categories: FilterCategory[]
  state: FilterState
  onChange: (next: FilterState) => void
  /** Instant mode: fired (debounced) on every change. */
  onApply?: (next: FilterState) => void
}) {
  const set = (patch: Partial<FilterState>) => {
    const next = { ...state, ...patch }
    onChange(next)
    onApply?.(next)
  }

  const hasLocation = state.lat !== "" && state.lng !== ""

  return (
    <div className="flex flex-col gap-6">
      <Fieldset legend="Category">
        <div className="flex flex-wrap gap-2">
          <Chip active={state.cat === ""} onClick={() => set({ cat: "" })}>
            All
          </Chip>
          {categories.map((c) => (
            <Chip
              key={c.slug}
              active={state.cat === c.slug}
              onClick={() => set({ cat: state.cat === c.slug ? "" : c.slug })}
            >
              {c.name}
              <span className="tnum ml-1.5 text-xs text-muted-foreground">{c.count}</span>
            </Chip>
          ))}
        </div>
      </Fieldset>

      <Fieldset legend="Price (₦)">
        <div className="flex items-center gap-2">
          <Label htmlFor="pmin" className="sr-only">
            Minimum price
          </Label>
          <Input
            id="pmin"
            type="text"
            inputMode="numeric"
            placeholder="Min"
            value={state.pmin}
            onChange={(e) => set({ pmin: e.target.value.replace(/\D/g, "").slice(0, 8) })}
            className="tnum"
          />
          <span aria-hidden="true" className="text-muted-foreground">
            –
          </span>
          <Label htmlFor="pmax" className="sr-only">
            Maximum price
          </Label>
          <Input
            id="pmax"
            type="text"
            inputMode="numeric"
            placeholder="Max"
            value={state.pmax}
            onChange={(e) => set({ pmax: e.target.value.replace(/\D/g, "").slice(0, 8) })}
            className="tnum"
          />
        </div>
      </Fieldset>

      <Fieldset legend="Rating">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Minimum rating">
          {RATING_STEPS.map((r) => (
            <Chip key={r.value} active={state.rating === r.value} onClick={() => set({ rating: r.value })}>
              {r.label}
            </Chip>
          ))}
        </div>
      </Fieldset>

      <NearbyField state={state} set={set} hasLocation={hasLocation} />

      <Fieldset legend="Turnaround">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Maximum turnaround">
          {DAY_STEPS.map((d) => (
            <Chip key={d} active={state.days === d} onClick={() => set({ days: d })}>
              {d === "" ? "Any" : `≤ ${d} days`}
            </Chip>
          ))}
        </div>
      </Fieldset>

      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="verified-switch" className="text-small text-foreground">
            Verified only
          </Label>
          <Switch
            id="verified-switch"
            checked={state.verified}
            onCheckedChange={(checked) => set({ verified: checked })}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col">
            <Label htmlFor="avail-switch" className="text-small text-foreground">
              Has live services
            </Label>
            <p className="text-xs text-muted-foreground">Hide tailors with nothing bookable</p>
          </div>
          <Switch
            id="avail-switch"
            checked={state.avail}
            onCheckedChange={(checked) => set({ avail: checked })}
          />
        </div>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Nearby: geolocation or manual area picker (spec 3.3)                */
/* ------------------------------------------------------------------ */

function NearbyField({
  state,
  set,
  hasLocation,
}: {
  state: FilterState
  set: (patch: Partial<FilterState>) => void
  hasLocation: boolean
}) {
  const [areaQuery, setAreaQuery] = React.useState("")
  const [areaResults, setAreaResults] = React.useState<{ lat: number; lng: number; label: string }[]>([])
  const [searching, setSearching] = React.useState(false)
  const debounce = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  React.useEffect(() => () => clearTimeout(debounce.current), [])

  const searchArea = () => {
    const q = areaQuery.trim()
    if (q.length < 3) return
    setSearching(true)
    fetch(`/api/geocode?q=${encodeURIComponent(q)}`)
      .then((r) => r.json())
      .then((data: { results?: { lat: number; lng: number; label: string }[] }) => {
        setAreaResults(data.results ?? [])
      })
      .catch(() => setAreaResults([]))
      .finally(() => setSearching(false))
  }

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      toast.error("Your browser can't share a location — search an area instead.")
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        set({
          lat: String(Math.round(pos.coords.latitude * 10000) / 10000),
          lng: String(Math.round(pos.coords.longitude * 10000) / 10000),
          loc: "My location",
        })
      },
      () => toast("Couldn't get your location — search an area instead."),
      { timeout: 8000 },
    )
  }

  return (
    <Fieldset legend="Distance">
      {hasLocation ? (
        <div className="flex flex-col gap-2.5">
          <p className="flex items-center gap-2 text-small text-foreground">
            <HugeiconsIcon icon={Location01Icon} className="size-4 shrink-0 text-accent-text" aria-hidden="true" />
            <span className="truncate">{state.loc || "Pinned location"}</span>
            <button
              type="button"
              onClick={() => set({ lat: "", lng: "", loc: "", km: "" })}
              className="pressable ml-auto inline-flex size-11 items-center justify-center rounded-full text-muted-foreground hoverfine:bg-surface-2"
              aria-label="Clear location"
            >
              <HugeiconsIcon icon={Cancel01Icon} className="size-4" aria-hidden="true" />
            </button>
          </p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Maximum distance">
            {KM_STEPS.map((km) => (
              <Chip key={km} active={state.km === km} onClick={() => set({ km })}>
                {km === "" ? "Any" : `≤ ${km} km`}
              </Chip>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          <div className="relative">
            <Label htmlFor="area-search" className="sr-only">
              Search an area
            </Label>
            <HugeiconsIcon icon={Search01Icon}
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id="area-search"
              type="search"
              placeholder="Search an area (e.g. Yaba)"
              value={areaQuery}
              onChange={(e) => setAreaQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  searchArea()
                }
              }}
              className="pl-9"
            />
          </div>
          {areaResults.length > 0 && (
            <ul className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm">
              {areaResults.map((r) => (
                <li key={`${r.lat}-${r.lng}`}>
                  <button
                    type="button"
                    onClick={() => {
                      set({
                        lat: String(r.lat),
                        lng: String(r.lng),
                        loc: r.label.split(",").slice(0, 2).join(", "),
                      })
                      setAreaResults([])
                      setAreaQuery("")
                    }}
                    className="pressable block w-full truncate px-4 py-2.5 text-left text-small hoverfine:bg-surface-2"
                  >
                    {r.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <Button type="button" variant="secondary" onClick={useMyLocation} className="w-full">
            <HugeiconsIcon icon={CrosshairIcon} aria-hidden="true" />
            Use my location
          </Button>
        </div>
      )}
    </Fieldset>
  )
}

/** Serialises filter state into a /search URL (keeps q + sort + show). */
export function filtersToUrl(state: FilterState, keep: URLSearchParams): string {
  return buildSearchUrl({
    q: keep.get("q") ?? undefined,
    cat: state.cat || undefined,
    pmin: state.pmin || undefined,
    pmax: state.pmax || undefined,
    rating: state.rating || undefined,
    lat: state.lat || undefined,
    lng: state.lng || undefined,
    loc: state.loc || undefined,
    km: state.km || undefined,
    days: state.days || undefined,
    verified: state.verified,
    avail: state.avail,
    sort: keep.get("sort") ?? undefined,
  })
}
