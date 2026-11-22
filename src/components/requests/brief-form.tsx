"use client"

/**
 * Brief composer/editor for the custom request board (D-112).
 *
 * Photos upload immediately to /api/uploads (kind=request, magic-byte
 * sniffed server-side) and are referenced by URL, mirroring the milestone
 * poster. The measurement attach passes only the profile ID — the server
 * re-reads the profile under the caller's ownership and freezes the
 * snapshot, so a tampered payload can't inject arbitrary measurements.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { createRequestAction, updateRequestAction } from "@/app/actions/requests"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { parseMoneyToMinor, formatMoney } from "@/lib/format"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, ImageAdd01Icon, LoaderCircleIcon } from "@hugeicons/core-free-icons"

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"]
const MAX_MB = 8
const MAX_PHOTOS = 6

export type BriefFormInitial = {
  title: string
  description: string
  categoryId: string
  budgetMinor: number | null
  deadlineDate: string | null
  fabricSource: "CUSTOMER" | "TAILOR" | "EITHER"
  refImages: string[]
  measurementProfileId: string | null
}

const FABRIC_OPTIONS: { value: BriefFormInitial["fabricSource"]; label: string; hint: string }[] = [
  { value: "CUSTOMER", label: "I'll supply the fabric", hint: "You hand the fabric to the tailor" },
  { value: "TAILOR", label: "The tailor supplies it", hint: "Priced into their bid" },
  { value: "EITHER", label: "Open to ideas", hint: "Let bids propose the best source" },
]

export function BriefForm({
  mode,
  categories,
  profiles,
  requestId,
  initial,
}: {
  mode: "create" | "edit"
  categories: { id: string; name: string }[]
  profiles: { id: string; label: string }[]
  requestId?: string
  initial?: BriefFormInitial
}) {
  const router = useRouter()
  const [title, setTitle] = React.useState(initial?.title ?? "")
  const [description, setDescription] = React.useState(initial?.description ?? "")
  const [categoryId, setCategoryId] = React.useState(initial?.categoryId ?? "")
  const [budget, setBudget] = React.useState(
    initial?.budgetMinor != null ? formatMoney(initial.budgetMinor).replace("₦", "") : "",
  )
  const [deadlineDate, setDeadlineDate] = React.useState(initial?.deadlineDate ?? "")
  const [fabricSource, setFabricSource] =
    React.useState<BriefFormInitial["fabricSource"]>(initial?.fabricSource ?? "EITHER")
  const [profileId, setProfileId] = React.useState(initial?.measurementProfileId ?? "none")
  const [photos, setPhotos] = React.useState<string[]>(initial?.refImages ?? [])
  const [uploading, setUploading] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  async function upload(files: FileList) {
    setUploading(true)
    try {
      const next = [...photos]
      for (const file of Array.from(files)) {
        if (next.length >= MAX_PHOTOS) {
          toast.error(`Up to ${MAX_PHOTOS} photos per brief.`)
          break
        }
        if (!IMAGE_TYPES.includes(file.type)) {
          toast.error(`${file.name}: use a JPG, PNG or WebP photo.`)
          continue
        }
        if (file.size > MAX_MB * 1024 * 1024) {
          toast.error(`${file.name} is over ${MAX_MB}MB.`)
          continue
        }
        const form = new FormData()
        form.set("kind", "request")
        form.set("file", file)
        const res = await fetch("/api/uploads", { method: "POST", body: form })
        const json = (await res.json()) as { ok?: boolean; url?: string; error?: string }
        if (!res.ok || !json.ok || !json.url) {
          toast.error(json.error ?? "Upload failed — try again.")
          continue
        }
        next.push(json.url)
      }
      setPhotos(next)
    } finally {
      setUploading(false)
      if (inputRef.current) inputRef.current.value = ""
    }
  }

  async function submit() {
    if (busy) return
    if (title.trim().length < 6) {
      toast.error("Give the brief a title (6+ characters).")
      return
    }
    if (description.trim().length < 20) {
      toast.error("Describe what you need made (20+ characters) — tailors bid on details.")
      return
    }
    if (!categoryId) {
      toast.error("Pick the category that fits best.")
      return
    }
    const budgetMinor = budget.trim() ? parseMoneyToMinor(budget) : null
    if (budget.trim() && budgetMinor == null) {
      toast.error("That budget amount doesn't parse — use e.g. 25,000.")
      return
    }

    setBusy(true)
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        categoryId,
        budgetMinor,
        deadlineDate: deadlineDate || null,
        fabricSource,
        refImages: photos,
        measurementProfileId: profileId === "none" ? null : profileId,
      }
      const res =
        mode === "create"
          ? await createRequestAction(payload)
          : requestId
            ? await updateRequestAction(requestId, payload)
            : { ok: false as const, error: "Missing brief id." }
      if (res.ok) {
        toast.success(
          mode === "create" ? "Brief posted — matching tailors have been notified" : "Brief updated",
        )
        if (mode === "create" && "requestId" in res) {
          router.push(`/requests/${res.requestId}`)
        } else {
          router.refresh()
        }
      } else {
        toast.error(res.error)
      }
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Field label="What do you need made?" htmlFor="br-title">
        <Input
          id="br-title"
          value={title}
          onChange={(e) => setTitle(e.target.value.slice(0, 80))}
          placeholder="e.g. Aso-ebi set for six — lace, emerald green"
        />
      </Field>

      <Field label="Category" htmlFor="br-cat">
        <Select value={categoryId} onValueChange={setCategoryId}>
          <SelectTrigger id="br-cat" className="w-full">
            <SelectValue placeholder="Pick the closest fit" />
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
        label="Describe the job"
        htmlFor="br-desc"
        hint="Occasion, style, fabric, count, anything the tailor should know — this is what they bid on."
      >
        <Textarea
          id="br-desc"
          rows={5}
          value={description}
          onChange={(e) => setDescription(e.target.value.slice(0, 2000))}
          placeholder="e.g. Six-piece lace set for a wedding in December. Emerald green with gold accents. I have inspiration photos attached. Based on the mainland but can travel for fittings."
        />
      </Field>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Budget (optional)" htmlFor="br-budget" hint="In naira — bids may come in above or below it.">
          <Input
            id="br-budget"
            inputMode="numeric"
            value={budget}
            onChange={(e) => setBudget(e.target.value)}
            placeholder="₦25,000"
          />
        </Field>
        <Field label="Needed by (optional)" htmlFor="br-deadline">
          <Input
            id="br-deadline"
            type="date"
            value={deadlineDate}
            min={new Date().toISOString().slice(0, 10)}
            onChange={(e) => setDeadlineDate(e.target.value)}
          />
        </Field>
      </div>

      <fieldset>
        <legend className="text-small font-medium">Fabric</legend>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {FABRIC_OPTIONS.map((opt) => (
            <label
              key={opt.value}
              className={`flex cursor-pointer flex-col gap-0.5 rounded-lg border p-3 transition-colors duration-150 ease-out focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                fabricSource === opt.value
                  ? "border-accent bg-accent/5"
                  : "border-border hover:border-accent/40"
              }`}
            >
              <span className="flex items-center gap-2">
                <input
                  type="radio"
                  name="fabricSource"
                  value={opt.value}
                  checked={fabricSource === opt.value}
                  onChange={() => setFabricSource(opt.value)}
                  className="accent-[var(--accent)]"
                />
                <span className="text-small font-medium">{opt.label}</span>
              </span>
              <span className="pl-6 text-xs text-muted-foreground">{opt.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-col gap-2">
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          className="sr-only"
          onChange={(e) => e.target.files && void upload(e.target.files)}
        />
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="self-start"
          disabled={uploading || photos.length >= MAX_PHOTOS}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={ImageAdd01Icon} className="size-4" aria-hidden="true" />
          )}
          {photos.length >= MAX_PHOTOS
            ? "Photo limit reached"
            : `Add inspiration photos (${photos.length}/${MAX_PHOTOS})`}
        </Button>
        {photos.length > 0 ? (
          <ul className="flex flex-wrap gap-2">
            {photos.map((url) => (
              <li key={url} className="relative">
                <img
                  src={url}
                  alt="Inspiration photo to attach"
                  className="size-16 rounded-md border border-border object-cover"
                />
                <button
                  type="button"
                  className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-danger text-white shadow-sm hover:bg-danger/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  aria-label="Remove photo"
                  onClick={() => setPhotos((p) => p.filter((u) => u !== url))}
                >
                  <HugeiconsIcon icon={Cancel01Icon} className="size-3" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">
            Photos are public to tailors browsing the board — skip any faces you&apos;d rather not share.
          </p>
        )}
      </div>

      {profiles.length > 0 ? (
        <Field
          label="Attach measurements (optional)"
          htmlFor="br-profile"
          hint="Frozen into the order if you award a bid — the tailor sees them only after the award."
        >
          <Select value={profileId} onValueChange={setProfileId}>
            <SelectTrigger id="br-profile" className="w-full sm:max-w-xs">
              <SelectValue placeholder="None" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">No measurements</SelectItem>
              {profiles.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      ) : null}

      <div className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">
          The brief stays open for 14 days. Awarding a bid creates a normal order — you pay only
          after the tailor accepts.
        </p>
        <Button type="submit" disabled={busy || uploading} aria-busy={busy} className="sm:self-end">
          {busy ? <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" /> : null}
          {mode === "create" ? "Post the brief" : "Save changes"}
        </Button>
      </div>
    </form>
  )
}
