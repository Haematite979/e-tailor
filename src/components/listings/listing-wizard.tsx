"use client"

/**
 * Listing create/edit wizard (Step 6, spec 3.2 + Section 9/10).
 *
 * Four steps, each persisted server-side on "Continue" (drafts resume
 * after a refresh — the row is created inactive on step 1, D-028). Steps
 * slide 200ms ease-out in the direction of travel (.form-step). Validation
 * runs inline on blur client-side and authoritatively server-side; money
 * is entered in naira and crosses the wire as integer kobo only.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { FULFILMENT_OPTIONS, measurementInfo } from "@/lib/catalog"
import { formatMoney, parseMoneyToMinor } from "@/lib/format"
import {
  addListingPhotoAction,
  moveListingPhotoAction,
  removeListingPhotoAction,
  saveListingBasicsAction,
  saveListingFulfilmentAction,
  saveListingOffersAction,
} from "@/app/actions/listings"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  ArrowLeft02Icon,
  Camera01Icon,
  ChevronLeftIcon,
  ChevronRightIcon,
  InformationCircleIcon,
  PackageIcon,
  ScissorsIcon,
  Tick02Icon,
  TrashIcon,
  TruckIcon,
} from "@hugeicons/core-free-icons"

export type WizardCategory = {
  id: string
  name: string
  measurementFields: string[]
}

export type ListingWizardData = {
  id: string | null
  slug: string | null
  title: string
  categoryId: string
  description: string
  basePriceMinor: number
  turnaroundDays: number
  revisionsIncluded: number
  media: string[]
  packages: { name: string; priceMinor: number; turnaroundDays: number; details: string }[]
  addons: { name: string; priceMinor: number }[]
  fulfilment: string[]
  active: boolean
}

const STEPS = [
  { key: "basics", label: "Basics", icon: ScissorsIcon },
  { key: "photos", label: "Photos", icon: Camera01Icon },
  { key: "offers", label: "Packages & add-ons", icon: PackageIcon },
  { key: "fulfilment", label: "Delivery & publish", icon: TruckIcon },
] as const

const MAX_PHOTOS = 8
const MIN_PRICE_MINOR = 50_000 // ₦500
const MAX_PRICE_MINOR = 500_000_000 // ₦5,000,000

/** kobo → plain naira edit string; keeps typing natural. */
function minorToInput(minor: number): string {
  return minor > 0 ? String(minor / 100) : ""
}

function parsePrice(input: string, min = MIN_PRICE_MINOR): number | null {
  const minor = parseMoneyToMinor(input)
  if (minor === null || minor < min || minor > MAX_PRICE_MINOR) return null
  return minor
}

export function ListingWizard({
  categories,
  initial,
  studioActive,
}: {
  categories: WizardCategory[]
  initial: ListingWizardData
  /** Whether the studio is ACTIVE — drafts explain why "live" waits. */
  studioActive: boolean
}) {
  const router = useRouter()

  const [step, setStep] = React.useState(0)
  const [dir, setDir] = React.useState<"forward" | "back">("forward")
  const [saving, setSaving] = React.useState(false)

  // Listing identity — set after the first save creates the row.
  const [id, setId] = React.useState<string | null>(initial.id)

  // Step 1 state
  const [title, setTitle] = React.useState(initial.title)
  const [categoryId, setCategoryId] = React.useState(initial.categoryId)
  const [description, setDescription] = React.useState(initial.description)
  const [basePrice, setBasePrice] = React.useState(minorToInput(initial.basePriceMinor))
  const [turnaround, setTurnaround] = React.useState(String(initial.turnaroundDays || 7))
  const [revisions, setRevisions] = React.useState(String(initial.revisionsIncluded ?? 1))

  // Step 2 state
  const [media, setMedia] = React.useState<string[]>(initial.media)
  const [uploading, setUploading] = React.useState(false)
  const fileInput = React.useRef<HTMLInputElement>(null)

  // Step 3 state
  const [packages, setPackages] = React.useState(
    initial.packages.map((p) => ({
      name: p.name,
      price: minorToInput(p.priceMinor),
      turnaroundDays: String(p.turnaroundDays),
      details: p.details,
    })),
  )
  const [addons, setAddons] = React.useState(
    initial.addons.map((a) => ({ name: a.name, price: minorToInput(a.priceMinor) })),
  )

  // Step 4 state
  const [fulfilment, setFulfilment] = React.useState<Set<string>>(new Set(initial.fulfilment))
  const [publish, setPublish] = React.useState(initial.active)

  const [errors, setErrors] = React.useState<Record<string, string>>({})

  const selectedCategory = categories.find((c) => c.id === categoryId) ?? null

  function setError(field: string, message?: string) {
    setErrors((prev) => ({ ...prev, [field]: message ?? "" }))
  }

  function go(next: number) {
    setDir(next > step ? "forward" : "back")
    setStep(next)
    setErrors({})
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  // ------------------------------------------------------------------ step 1

  function validateBasics(): boolean {
    let ok = true
    if (title.trim().length < 3) {
      setError("title", "Give the service a clear title (at least 3 characters).")
      ok = false
    }
    if (!categoryId) {
      setError("categoryId", "Pick a category.")
      ok = false
    }
    if (description.trim().length < 40) {
      setError("description", "Describe the service — at least 40 characters helps customers decide.")
      ok = false
    }
    if (parsePrice(basePrice) === null) {
      setError("basePrice", "Base price must be between ₦500 and ₦5,000,000.")
      ok = false
    }
    const t = Number(turnaround)
    if (!Number.isInteger(t) || t < 1 || t > 365) {
      setError("turnaround", "Turnaround is 1–365 days.")
      ok = false
    }
    const r = Number(revisions)
    if (!Number.isInteger(r) || r < 0 || r > 10) {
      setError("revisions", "Revisions included: 0–10.")
      ok = false
    }
    return ok
  }

  async function continueBasics() {
    if (!validateBasics()) return
    setSaving(true)
    const res = await saveListingBasicsAction({
      id,
      title: title.trim(),
      categoryId,
      description: description.trim(),
      basePriceMinor: parsePrice(basePrice),
      turnaroundDays: Number(turnaround),
      revisionsIncluded: Number(revisions),
    })
    setSaving(false)
    if (!res.ok) {
      setError(res.field ?? "form", res.error)
      return
    }
    const wasNew = id === null
    setId(res.id)
    if (wasNew) {
      // Move to the edit URL so a refresh resumes in place.
      window.history.replaceState(null, "", `/studio/listings/${res.id}/edit`)
      toast.success("Draft created")
    } else {
      toast.success("Basics saved")
    }
    go(1)
  }

  // ------------------------------------------------------------------ step 2

  async function uploadPhotos(files: FileList) {
    if (!id) return
    setError("photos", "")
    const supported = ["image/jpeg", "image/png", "image/webp"]
    const batch = [...files].slice(0, MAX_PHOTOS - media.length)
    if (batch.length === 0) {
      toast.error(`Up to ${MAX_PHOTOS} photos per service.`)
      return
    }

    setUploading(true)
    for (const file of batch) {
      if (!supported.includes(file.type)) {
        toast.error(`${file.name}: photos must be JPG, PNG or WebP.`)
        continue
      }
      if (file.size > 8 * 1024 * 1024) {
        toast.error(`${file.name}: over the 8MB limit.`)
        continue
      }
      try {
        const form = new FormData()
        form.set("file", file)
        form.set("kind", "listing")
        const res = await fetch("/api/uploads", { method: "POST", body: form })
        const data = (await res.json()) as { url?: string; error?: string }
        if (!res.ok || !data.url) {
          toast.error(data.error ?? `${file.name}: upload failed.`)
          continue
        }
        const added = await addListingPhotoAction(id, data.url)
        if (!added.ok) {
          toast.error(added.error)
          continue
        }
        setMedia((prev) => [...prev, data.url!])
      } catch {
        toast.error(`${file.name}: network error — retry.`)
      }
    }
    setUploading(false)
  }

  async function removePhoto(url: string) {
    if (!id) return
    const res = await removeListingPhotoAction(id, url)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    setMedia((prev) => prev.filter((m) => m !== url))
  }

  async function movePhoto(url: string, direction: "earlier" | "later") {
    if (!id) return
    const index = media.indexOf(url)
    const target = direction === "earlier" ? index - 1 : index + 1
    if (target < 0 || target >= media.length) return
    const res = await moveListingPhotoAction(id, url, direction)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    setMedia((prev) => {
      const next = [...prev]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  // ------------------------------------------------------------------ step 3

  function validateOffers(): boolean {
    let ok = true
    if (packages.length > 4) {
      setError("packages", "Up to 4 packages.")
      ok = false
    }
    packages.forEach((p, i) => {
      if (p.name.trim().length < 2) {
        setError(`pkg-name-${i}`, "Package names need at least 2 characters.")
        ok = false
      }
      if (parsePrice(p.price, 100_000) === null) {
        setError(`pkg-price-${i}`, "Between ₦1,000 and ₦5,000,000.")
        ok = false
      }
      const t = Number(p.turnaroundDays)
      if (!Number.isInteger(t) || t < 1 || t > 365) {
        setError(`pkg-days-${i}`, "1–365 days.")
        ok = false
      }
    })
    if (addons.length > 8) {
      setError("addons", "Up to 8 add-ons.")
      ok = false
    }
    addons.forEach((a, i) => {
      if (a.name.trim().length < 2) {
        setError(`addon-name-${i}`, "Add-on names need at least 2 characters.")
        ok = false
      }
      if (parsePrice(a.price, 100) === null) {
        setError(`addon-price-${i}`, "Between ₦1 and ₦5,000,000.")
        ok = false
      }
    })
    return ok
  }

  async function continueOffers() {
    if (!id) return
    if (!validateOffers()) return
    setSaving(true)
    const res = await saveListingOffersAction({
      id,
      packages: packages.map((p) => ({
        name: p.name.trim(),
        priceMinor: parsePrice(p.price, 100_000)!,
        turnaroundDays: Number(p.turnaroundDays),
        details: p.details.trim(),
      })),
      addons: addons.map((a) => ({
        name: a.name.trim(),
        priceMinor: parsePrice(a.price, 100)!,
      })),
    })
    setSaving(false)
    if (!res.ok) {
      setError(res.field ?? "form", res.error)
      return
    }
    toast.success("Packages & add-ons saved")
    go(3)
  }

  // ------------------------------------------------------------------ step 4

  function toggleFulfilment(value: string, checked: boolean) {
    setFulfilment((prev) => {
      const next = new Set(prev)
      if (checked) next.add(value)
      else next.delete(value)
      return next
    })
    setError("fulfilment", "")
  }

  async function finish() {
    if (!id) return
    if (fulfilment.size === 0) {
      setError("fulfilment", "Offer at least one way to get the work done.")
      return
    }
    if (publish && media.length === 0) {
      setError("photos", "Add at least one photo before going live.")
      toast.error("Add at least one photo before going live.")
      go(1)
      return
    }
    setSaving(true)
    const res = await saveListingFulfilmentAction({
      id,
      fulfilment: [...fulfilment],
      publish,
    })
    setSaving(false)
    if (!res.ok) {
      setError(res.field ?? "form", res.error)
      return
    }
    toast.success(publish ? "Service published" : "Service saved as a draft")
    router.push("/studio/listings")
    router.refresh()
  }

  // ------------------------------------------------------------------ render

  const fromPriceMinor = Math.min(
    parsePrice(basePrice) ?? Number.MAX_SAFE_INTEGER,
    ...packages.map((p) => parsePrice(p.price, 100_000) ?? Number.MAX_SAFE_INTEGER),
  )

  return (
    <div className="flex w-full flex-col gap-6">
      {/* Progress header */}
      <nav aria-label="Listing progress">
        <p className="sr-only">{`Step ${step + 1} of ${STEPS.length}: ${STEPS[step].label}`}</p>
        <ol className="flex items-center gap-1.5">
          {STEPS.map((s, i) => (
            <li key={s.key} className="flex-1">
              <div
                aria-current={i === step ? "step" : undefined}
                title={s.label}
                className={`h-1.5 rounded-full transition-colors duration-150 ${
                  i <= step ? "bg-primary" : "bg-surface-2"
                }`}
              />
              <span
                className={`mt-1.5 hidden text-small sm:block ${
                  i === step ? "font-medium text-foreground" : "text-muted-foreground"
                }`}
              >
                {s.label}
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-1 text-small font-medium text-muted-foreground sm:hidden">
          Step {step + 1} of {STEPS.length} · {STEPS[step].label}
        </p>
      </nav>

      {/* ---------------------------------------------------------------- 1 */}
      {STEPS[step].key === "basics" ? (
        <div key="step-0" data-dir={dir} className="form-step flex flex-col gap-5">
          <Field
            label="Service title"
            hint="What customers see first — e.g. “Bespoke Ankara midi dress”."
            error={errors.title}
          >
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => validateBasics()}
              maxLength={80}
              placeholder="Two-piece suit, fully canvassed"
              disabled={saving}
            />
          </Field>

          <Field label="Category" error={errors.categoryId}>
            <Select
              value={categoryId}
              onValueChange={(v) => {
                setCategoryId(v)
                setError("categoryId", "")
              }}
            >
              <SelectTrigger aria-label="Category" disabled={saving}>
                <SelectValue placeholder="Pick a category" />
              </SelectTrigger>
              <SelectContent>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field
            label="Description"
            hint="Fabric rules, what's included, fittings, care instructions."
            error={errors.description}
          >
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={() => validateBasics()}
              rows={5}
              maxLength={2000}
              disabled={saving}
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Base price (₦)" error={errors.basePrice}>
              <Input
                value={basePrice}
                onChange={(e) => setBasePrice(e.target.value)}
                onBlur={() => validateBasics()}
                inputMode="decimal"
                placeholder="18500"
                disabled={saving}
                className="tabular-nums"
              />
            </Field>
            <Field label="Turnaround (days)" error={errors.turnaround}>
              <Input
                value={turnaround}
                onChange={(e) => setTurnaround(e.target.value)}
                onBlur={() => validateBasics()}
                inputMode="numeric"
                placeholder="7"
                disabled={saving}
                className="tabular-nums"
              />
            </Field>
            <Field label="Revisions included" error={errors.revisions}>
              <Input
                value={revisions}
                onChange={(e) => setRevisions(e.target.value)}
                onBlur={() => validateBasics()}
                inputMode="numeric"
                placeholder="1"
                disabled={saving}
                className="tabular-nums"
              />
            </Field>
          </div>

          {selectedCategory ? (
            <div className="flex items-start gap-2.5 rounded-md border border-border bg-surface-2 p-3 text-small text-muted-foreground">
              <HugeiconsIcon icon={InformationCircleIcon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>
                Customers ordering this service will provide:{" "}
                <span className="font-medium text-foreground">
                  {selectedCategory.measurementFields.map((f) => measurementInfo(f).label).join(", ")}
                </span>
                . Set by the platform category — you can review them at checkout.
              </p>
            </div>
          ) : null}

          {errors.form ? (
            <p className="text-small text-destructive" role="alert">
              {errors.form}
            </p>
          ) : null}

          <Button size="lg" loading={saving} disabled={saving} onClick={() => void continueBasics()}>
            {id === null ? "Create draft & continue" : "Save & continue"}
          </Button>
        </div>
      ) : null}

      {/* ---------------------------------------------------------------- 2 */}
      {STEPS[step].key === "photos" ? (
        <div key="step-1" data-dir={dir} className="form-step flex flex-col gap-5">
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void uploadPhotos(e.target.files)
              e.target.value = ""
            }}
            disabled={uploading || saving}
          />

          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={uploading || saving || media.length >= MAX_PHOTOS}
            className="pressable flex min-h-28 w-full flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed border-border bg-surface-2 p-4 text-center hover:bg-surface-hover disabled:opacity-60"
          >
            <HugeiconsIcon icon={Add01Icon} className="size-6 text-muted-foreground" aria-hidden="true" />
            <span className="text-small font-medium text-foreground">
              {uploading ? "Uploading…" : "Add photos"}
            </span>
            <span className="text-small text-muted-foreground">
              JPG, PNG or WebP up to 8MB — {media.length}/{MAX_PHOTOS}, first photo is the cover
            </span>
          </button>

          {media.length === 0 ? (
            <p className="flex items-center gap-1.5 text-small text-muted-foreground" role="status">
              <HugeiconsIcon icon={InformationCircleIcon} className="size-3.5 shrink-0" aria-hidden="true" />
              At least one photo is required before the service goes live.
            </p>
          ) : null}

          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {media.map((url, index) => (
              <li key={url} className="relative flex flex-col gap-1">
                <img
                  src={url}
                  alt={`Service photo ${index + 1}`}
                  className="aspect-square w-full rounded-md border border-border object-cover"
                  loading="lazy"
                />
                {index === 0 ? (
                  <span className="absolute left-1.5 top-1.5 rounded-full bg-surface/95 px-2 py-0.5 text-xs font-semibold text-foreground shadow-sm">
                    Cover
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => void removePhoto(url)}
                  disabled={saving}
                  aria-label={`Remove photo ${index + 1}`}
                  className="pressable absolute right-1.5 top-1.5 flex size-11 items-center justify-center rounded-full bg-surface/95 text-muted-foreground shadow-sm hover:text-destructive"
                >
                  <HugeiconsIcon icon={TrashIcon} className="size-4" aria-hidden="true" />
                </button>
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => void movePhoto(url, "earlier")}
                    disabled={saving || index === 0}
                    aria-label={`Move photo ${index + 1} earlier`}
                    className="pressable flex size-11 items-center justify-center rounded-md border border-border bg-surface text-muted-foreground disabled:opacity-40"
                  >
                    <HugeiconsIcon icon={ChevronLeftIcon} className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void movePhoto(url, "later")}
                    disabled={saving || index === media.length - 1}
                    aria-label={`Move photo ${index + 1} later`}
                    className="pressable flex size-11 items-center justify-center rounded-md border border-border bg-surface text-muted-foreground disabled:opacity-40"
                  >
                    <HugeiconsIcon icon={ChevronRightIcon} className="size-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ul>

          {errors.photos ? (
            <p className="text-small text-destructive" role="alert">
              {errors.photos}
            </p>
          ) : null}

          <Button size="lg" loading={saving} disabled={saving || uploading} onClick={() => go(2)}>
            Continue
          </Button>
        </div>
      ) : null}

      {/* ---------------------------------------------------------------- 3 */}
      {STEPS[step].key === "offers" ? (
        <div key="step-2" data-dir={dir} className="form-step flex flex-col gap-6">
          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-h3">Packages</h2>
                <p className="text-small text-muted-foreground">
                  Basic / Standard / Premium tiers with their own price and turnaround. Optional.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={saving || packages.length >= 4}
                onClick={() =>
                  setPackages((prev) => [
                    ...prev,
                    { name: "", price: "", turnaroundDays: turnaround, details: "" },
                  ])
                }
              >
                <HugeiconsIcon icon={Add01Icon} className="size-4" aria-hidden="true" /> Add
              </Button>
            </div>

            {packages.length === 0 ? (
              <p className="rounded-md border border-dashed border-border bg-surface-2 p-3 text-small text-muted-foreground">
                No packages — customers order at the base price (
                {formatMoney(parsePrice(basePrice) ?? 0)}).
              </p>
            ) : null}

            <ul className="flex flex-col gap-3">
              {packages.map((p, i) => (
                <li
                  key={i}
                  className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3"
                >
                  <div className="flex items-center gap-2">
                    <span className="flex-1">
                      <Input
                        value={p.name}
                        onChange={(e) =>
                          setPackages((prev) =>
                            prev.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                          )
                        }
                        placeholder="Standard"
                        maxLength={40}
                        disabled={saving}
                        aria-label={`Package ${i + 1} name`}
                      />
                    </span>
                    <button
                      type="button"
                      onClick={() => setPackages((prev) => prev.filter((_, j) => j !== i))}
                      disabled={saving}
                      aria-label={`Remove package ${i + 1}`}
                      className="pressable flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-destructive"
                    >
                      <HugeiconsIcon icon={TrashIcon} className="size-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      value={p.price}
                      onChange={(e) =>
                        setPackages((prev) =>
                          prev.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)),
                        )
                      }
                      inputMode="decimal"
                      placeholder="Price (₦)"
                      disabled={saving}
                      aria-label={`Package ${i + 1} price in naira`}
                      className="tabular-nums"
                    />
                    <Input
                      value={p.turnaroundDays}
                      onChange={(e) =>
                        setPackages((prev) =>
                          prev.map((x, j) => (j === i ? { ...x, turnaroundDays: e.target.value } : x)),
                        )
                      }
                      inputMode="numeric"
                      placeholder="Days"
                      disabled={saving}
                      aria-label={`Package ${i + 1} turnaround days`}
                      className="tabular-nums"
                    />
                  </div>
                  {errors[`pkg-name-${i}`] || errors[`pkg-price-${i}`] || errors[`pkg-days-${i}`] ? (
                    <p className="text-small text-destructive" role="alert">
                      {errors[`pkg-name-${i}`] ?? errors[`pkg-price-${i}`] ?? errors[`pkg-days-${i}`]}
                    </p>
                  ) : null}
                  <Input
                    value={p.details}
                    onChange={(e) =>
                      setPackages((prev) =>
                        prev.map((x, j) => (j === i ? { ...x, details: e.target.value } : x)),
                      )
                    }
                    placeholder="What's included — e.g. lined bodice, two fittings"
                    maxLength={300}
                    disabled={saving}
                    aria-label={`Package ${i + 1} details`}
                  />
                </li>
              ))}
            </ul>
          </section>

          <section className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-h3">Add-ons</h2>
                <p className="text-small text-muted-foreground">
                  Extras customers can add — rush fees, fabric, embroidery.
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={saving || addons.length >= 8}
                onClick={() => setAddons((prev) => [...prev, { name: "", price: "" }])}
              >
                <HugeiconsIcon icon={Add01Icon} className="size-4" aria-hidden="true" /> Add
              </Button>
            </div>

            {addons.length === 0 ? (
              <p className="rounded-md border border-dashed border-border bg-surface-2 p-3 text-small text-muted-foreground">
                No add-ons yet.
              </p>
            ) : null}

            <ul className="flex flex-col gap-2">
              {addons.map((a, i) => (
                <li key={i} className="flex items-center gap-2">
                  <span className="flex-1">
                    <Input
                      value={a.name}
                      onChange={(e) =>
                        setAddons((prev) =>
                          prev.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)),
                        )
                      }
                      placeholder="Rush fee (3 days)"
                      maxLength={60}
                      disabled={saving}
                      aria-label={`Add-on ${i + 1} name`}
                    />
                  </span>
                  <span className="w-32">
                    <Input
                      value={a.price}
                      onChange={(e) =>
                        setAddons((prev) =>
                          prev.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)),
                        )
                      }
                      inputMode="decimal"
                      placeholder="₦"
                      disabled={saving}
                      aria-label={`Add-on ${i + 1} price in naira`}
                      className="tabular-nums"
                    />
                  </span>
                  <button
                    type="button"
                    onClick={() => setAddons((prev) => prev.filter((_, j) => j !== i))}
                    disabled={saving}
                    aria-label={`Remove add-on ${i + 1}`}
                    className="pressable flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-destructive"
                  >
                    <HugeiconsIcon icon={TrashIcon} className="size-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {errors.addons ? (
              <p className="text-small text-destructive" role="alert">
                {errors.addons}
              </p>
            ) : null}
          </section>

          <Button size="lg" loading={saving} disabled={saving} onClick={() => void continueOffers()}>
            Save & continue
          </Button>
        </div>
      ) : null}

      {/* ---------------------------------------------------------------- 4 */}
      {STEPS[step].key === "fulfilment" ? (
        <div key="step-3" data-dir={dir} className="form-step flex flex-col gap-5">
          <fieldset className="flex flex-col gap-3">
            <legend className="font-display text-h3">How the work gets done</legend>
            <p className="text-small text-muted-foreground">
              Pick everything you can offer. Customers choose one at checkout.
            </p>
            <ul className="flex flex-col gap-2">
              {FULFILMENT_OPTIONS.map((option) => (
                <li
                  key={option.value}
                  className={`flex items-start gap-3 rounded-md border p-3 ${
                    option.available
                      ? "border-border bg-surface"
                      : "border-dashed border-border bg-surface-2 opacity-60"
                  }`}
                >
                  <Checkbox
                    checked={fulfilment.has(option.value)}
                    onCheckedChange={(checked) => toggleFulfilment(option.value, checked === true)}
                    disabled={saving || !option.available}
                    aria-label={option.label}
                    className="mt-0.5"
                  />
                  <div className="flex flex-col">
                    <span className="text-small font-medium text-foreground">
                      {option.label}
                      {!option.available ? (
                        <span className="ml-2 rounded-full bg-surface-2 px-2 py-0.5 text-xs text-muted-foreground">
                          Phase 2
                        </span>
                      ) : null}
                    </span>
                    <span className="text-small text-muted-foreground">{option.description}</span>
                  </div>
                </li>
              ))}
            </ul>
            {errors.fulfilment ? (
              <p className="text-small text-destructive" role="alert">
                {errors.fulfilment}
              </p>
            ) : null}
          </fieldset>

          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-md border border-border bg-surface p-4 sm:grid-cols-2">
            <div className="flex flex-col">
              <dt className="text-small font-medium text-muted-foreground">Service</dt>
              <dd className="text-small text-foreground">{title || "—"}</dd>
            </div>
            <div className="flex flex-col">
              <dt className="text-small font-medium text-muted-foreground">From</dt>
              <dd className="text-small tabular-nums text-foreground">
                {fromPriceMinor < Number.MAX_SAFE_INTEGER ? formatMoney(fromPriceMinor) : "—"}
              </dd>
            </div>
            <div className="flex flex-col">
              <dt className="text-small font-medium text-muted-foreground">Photos</dt>
              <dd className={`text-small ${media.length > 0 ? "text-foreground" : "text-destructive"}`}>
                {media.length} photo{media.length === 1 ? "" : "s"}
              </dd>
            </div>
            <div className="flex flex-col">
              <dt className="text-small font-medium text-muted-foreground">Packages / add-ons</dt>
              <dd className="text-small text-foreground">
                {packages.length} / {addons.length}
              </dd>
            </div>
            <div className="flex flex-col">
              <dt className="text-small font-medium text-muted-foreground">Turnaround</dt>
              <dd className="text-small tabular-nums text-foreground">{turnaround} days</dd>
            </div>
            <div className="flex flex-col">
              <dt className="text-small font-medium text-muted-foreground">Revisions included</dt>
              <dd className="text-small tabular-nums text-foreground">{revisions}</dd>
            </div>
          </dl>

          <label className="flex items-start justify-between gap-3 rounded-md border border-border bg-surface p-4">
            <span className="flex flex-col">
              <span className="text-small font-medium text-foreground">
                {initial.active ? "Keep this service live" : "Publish this service"}
              </span>
              <span className="text-small text-muted-foreground">
                {studioActive
                  ? "Live services appear on your storefront and in search."
                  : "Your studio is still under review — services you publish now go live automatically once you're approved."}
              </span>
            </span>
            <Switch
              checked={publish}
              onCheckedChange={setPublish}
              disabled={saving}
              aria-label="Publish"
            />
          </label>

          {errors.form || errors.photos ? (
            <p className="text-small text-destructive" role="alert">
              {errors.form ?? errors.photos}
            </p>
          ) : null}

          <Button size="lg" loading={saving} disabled={saving} onClick={() => void finish()}>
            <HugeiconsIcon icon={Tick02Icon} className="size-4" aria-hidden="true" />
            {publish ? (initial.active ? "Save changes" : "Publish service") : "Save as draft"}
          </Button>
        </div>
      ) : null}

      {/* Back navigation */}
      {step > 0 ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          onClick={() => go(step - 1)}
          disabled={saving}
        >
          <HugeiconsIcon icon={ArrowLeft02Icon} className="size-4" aria-hidden="true" />
          Back
        </Button>
      ) : null}
    </div>
  )
}
