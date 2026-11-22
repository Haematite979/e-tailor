"use client"

/**
 * Map pin picker (Step 5 onboarding) — spec 3.1 "location (address +
 * map pin)".
 *
 * Leaflet + OpenStreetMap tiles: no API key, no usage billing, works on
 * a self-hosted budget (D-024). Address search goes through our own
 * /api/geocode proxy (rate-limited + cached, keeps Nominatim's usage
 * policy). The pin is set by clicking the map, dragging the marker, or
 * picking a search result. Reduced motion disables Leaflet's zoom/fade
 * animations (spec Section 8).
 */
import * as React from "react"
import type { Map as LeafletMap, Marker } from "leaflet"
import { useTheme } from "next-themes"

import { Input } from "@/components/ui/input"
import "leaflet/dist/leaflet.css"
import { HugeiconsIcon } from "@hugeicons/react"
import { Search01Icon } from "@hugeicons/core-free-icons"

export type Pin = { lat: number; lng: number }

export function MapPicker({
  value,
  onChange,
  disabled,
}: {
  value: Pin | null
  onChange: (pin: Pin) => void
  disabled?: boolean
}) {
  const { resolvedTheme } = useTheme()
  const containerRef = React.useRef<HTMLDivElement>(null)
  const mapRef = React.useRef<LeafletMap | null>(null)
  const markerRef = React.useRef<Marker | null>(null)
  const onChangeRef = React.useRef(onChange)
  onChangeRef.current = onChange

  const [query, setQuery] = React.useState("")
  const [results, setResults] = React.useState<{ lat: number; lng: number; label: string }[]>([])
  const [searching, setSearching] = React.useState(false)
  const [searchError, setSearchError] = React.useState<string | null>(null)

  // Create the map once (Leaflet is imported dynamically: browser-only).
  React.useEffect(() => {
    let cancelled = false

    void (async () => {
      const L = (await import("leaflet")).default
      if (cancelled || !containerRef.current || mapRef.current) return

      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      const map = L.map(containerRef.current, {
        center: value ? [value.lat, value.lng] : [6.5244, 3.3792], // Lagos
        zoom: value ? 15 : 11,
        zoomControl: true,
        attributionControl: true,
        zoomAnimation: !reduced,
        fadeAnimation: !reduced,
        markerZoomAnimation: !reduced,
      })
      mapRef.current = map

      L.tileLayer(
        resolvedTheme === "dark"
          ? "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
          : "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        },
      ).addTo(map)

      const icon = L.divIcon({
        className: "etailor-pin",
        html: '<span class="etailor-pin-dot"></span>',
        iconSize: [22, 22],
        iconAnchor: [11, 22],
      })

      const setPin = (lat: number, lng: number) => {
        if (!mapRef.current) return
        if (!markerRef.current) {
          markerRef.current = L.marker([lat, lng], { icon, draggable: true }).addTo(mapRef.current)
          markerRef.current.on("dragend", () => {
            const pos = markerRef.current!.getLatLng()
            onChangeRef.current({ lat: pos.lat, lng: pos.lng })
          })
        } else {
          markerRef.current.setLatLng([lat, lng])
        }
      }

      if (value) setPin(value.lat, value.lng)

      map.on("click", (e) => {
        setPin(e.latlng.lat, e.latlng.lng)
        onChangeRef.current({ lat: e.latlng.lat, lng: e.latlng.lng })
      })

      // Keep the map honest after layout changes (step slide-in).
      const ro = new ResizeObserver(() => mapRef.current?.invalidateSize())
      ro.observe(containerRef.current)
    })()

    return () => {
      cancelled = true
      mapRef.current?.remove()
      mapRef.current = null
      markerRef.current = null
    }
     
  }, [])

  // Swap tiles when the theme flips.
  const themeRef = React.useRef(resolvedTheme)
  React.useEffect(() => {
    if (themeRef.current === resolvedTheme) return
    themeRef.current = resolvedTheme
    if (!mapRef.current) return
    void (async () => {
      const L = (await import("leaflet")).default
      mapRef.current!.eachLayer((layer) => {
        if (layer instanceof L.TileLayer) mapRef.current!.removeLayer(layer)
      })
      L.tileLayer(
        resolvedTheme === "dark"
          ? "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
          : "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
        {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        },
      ).addTo(mapRef.current!)
    })()
  }, [resolvedTheme])

  async function search(e: React.FormEvent) {
    e.preventDefault()
    if (query.trim().length < 3) return
    setSearching(true)
    setSearchError(null)
    setResults([])
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(query.trim())}`)
      const data = (await res.json()) as {
        results?: { lat: number; lng: number; label: string }[]
        error?: string
      }
      if (data.error) setSearchError(data.error)
      setResults(data.results ?? [])
    } catch {
      setSearchError("Search is unavailable — drop the pin on the map instead.")
    } finally {
      setSearching(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={search} className="flex gap-2">
        <div className="relative flex-1">
          <HugeiconsIcon icon={Search01Icon}
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            className="pl-9"
            placeholder="Search an address, e.g. Bode Thomas Surulere"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={disabled || searching}
            aria-label="Search an address"
          />
        </div>
        <button
          type="submit"
          disabled={disabled || searching || query.trim().length < 3}
          className="pressable h-11 rounded-md border border-border bg-surface px-4 text-small font-medium text-foreground hover:bg-surface-hover disabled:pointer-events-none disabled:opacity-50"
        >
          {searching ? "Searching…" : "Find"}
        </button>
      </form>

      {searchError ? <p className="text-small text-muted-foreground">{searchError}</p> : null}

      {results.length > 0 ? (
        <ul className="flex max-h-40 flex-col overflow-y-auto rounded-md border border-border bg-surface">
          {results.map((r, i) => (
            <li key={`${r.lat}-${r.lng}-${i}`}>
              <button
                type="button"
                className="w-full border-b border-border/60 px-3 py-2.5 text-left text-small text-foreground last:border-b-0 hover:bg-surface-hover"
                onClick={() => {
                  mapRef.current?.setView([r.lat, r.lng], 16)
                  markerRef.current?.setLatLng([r.lat, r.lng])
                  onChange(r)
                  setResults([])
                  setQuery("")
                }}
              >
                {r.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div
        ref={containerRef}
        role="application"
        aria-label="Map — click to set your workshop pin"
        className="map-picker-frame h-64 w-full overflow-hidden rounded-md border border-border"
      />
      <p className="text-small text-muted-foreground">
        {value
          ? `Pin set at ${value.lat.toFixed(4)}, ${value.lng.toFixed(4)} — drag the marker to fine-tune.`
          : "Click the map to drop your workshop pin."}
      </p>
    </div>
  )
}
