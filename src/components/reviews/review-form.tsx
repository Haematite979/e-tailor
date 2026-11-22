"use client"

/**
 * Review form (Step 12, spec 3.8): overall + 4 sub-scores, text, up to 4
 * photos. Shown on the order page for COMPLETED orders without a review.
 * Photos upload immediately (kind=review, magic-byte sniffed) and are
 * referenced by the Review row the action creates — they render on the
 * public storefront afterwards.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { submitReviewAction } from "@/app/actions/reviews"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { StarRatingInput } from "@/components/reviews/star-rating"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, ImageAdd01Icon, LoaderCircleIcon } from "@hugeicons/core-free-icons"

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"]
const MAX_MB = 8

type Scores = {
  rating: number
  fit: number
  quality: number
  communication: number
  timeliness: number
}

const SUB_LABELS: { key: keyof Scores; label: string; hint: string }[] = [
  { key: "fit", label: "Fit", hint: "How well the garment fits" },
  { key: "quality", label: "Quality", hint: "Stitching, finishing, fabric handling" },
  { key: "communication", label: "Communication", hint: "Updates, responsiveness" },
  { key: "timeliness", label: "Timeliness", hint: "Delivered by the agreed due date" },
]

export function ReviewForm({
  orderId,
  tailorName,
}: {
  orderId: string
  tailorName: string
}) {
  const router = useRouter()
  const [scores, setScores] = React.useState<Scores>({
    rating: 0,
    fit: 0,
    quality: 0,
    communication: 0,
    timeliness: 0,
  })
  const [body, setBody] = React.useState("")
  const [photos, setPhotos] = React.useState<string[]>([])
  const [uploading, setUploading] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  const set = (key: keyof Scores) => (n: number) => setScores((s) => ({ ...s, [key]: n }))

  async function upload(files: FileList) {
    setUploading(true)
    try {
      const next = [...photos]
      for (const file of Array.from(files)) {
        if (next.length >= 4) {
          toast.error("Up to 4 photos per review.")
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
        form.set("kind", "review")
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
    if (scores.rating === 0) {
      toast.error("Pick an overall star rating first.")
      return
    }
    const missing = SUB_LABELS.find((s) => scores[s.key] === 0)
    if (missing) {
      toast.error(`Rate ${missing.label.toLowerCase()} too — all four count.`)
      return
    }
    if (body.trim().length < 10) {
      toast.error("Share a few words — at least 10 characters.")
      return
    }
    setBusy(true)
    try {
      const res = await submitReviewAction(orderId, {
        ...scores,
        body: body.trim(),
        photos,
      })
      if (res.ok) {
        toast.success("Review posted — thank you!")
        router.refresh()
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
      <div className="flex flex-col gap-2">
        <StarRatingInput name="review-overall" label="Overall rating" value={scores.rating} onChange={set("rating")} size="lg" />
        <p className="text-small text-muted-foreground">
          The headline number customers see first for {tailorName}.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {SUB_LABELS.map((s) => (
          <div key={s.key} className="flex flex-col gap-1">
            <StarRatingInput name={`review-${s.key}`} label={s.label} value={scores[s.key]} onChange={set(s.key)} />
            <p className="text-xs text-muted-foreground">{s.hint}</p>
          </div>
        ))}
      </div>

      <Field label="Your review" htmlFor="review-body" hint="What it was like to order from this tailor — 10 to 2000 characters.">
        <Textarea
          id="review-body"
          rows={4}
          value={body}
          onChange={(e) => setBody(e.target.value.slice(0, 2000))}
          placeholder="How was the fit, the fabric, the updates, the delivery…"
        />
      </Field>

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
          disabled={uploading || photos.length >= 4}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={ImageAdd01Icon} className="size-4" aria-hidden="true" />
          )}
          {photos.length >= 4 ? "Photo limit reached" : `Add photos (${photos.length}/4)`}
        </Button>
        {photos.length > 0 ? (
          <ul className="flex flex-wrap gap-2">
            {photos.map((url) => (
              <li key={url} className="relative">
                <img
                  src={url}
                  alt="Photo to attach to the review"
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
            Optional. Photos from completed orders appear on the tailor&apos;s public page.
          </p>
        )}
      </div>

      <Button type="submit" disabled={busy || uploading} aria-busy={busy} className="self-start">
        {busy ? <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" /> : null}
        Post review
      </Button>
    </form>
  )
}
