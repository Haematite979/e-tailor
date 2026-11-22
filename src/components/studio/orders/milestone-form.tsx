"use client"

/**
 * Milestone poster (Step 10, spec 3.5): title + note + up to 6 progress
 * photos, uploaded immediately to /api/uploads (kind=milestone, magic-byte
 * sniffed server-side) and referenced by the Milestone row the action
 * creates. Photos render to the customer with short-lived signed URLs.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { postMilestoneAction } from "@/app/actions/order-tailor"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, ImageAdd01Icon, LoaderCircleIcon } from "@hugeicons/core-free-icons"

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"]
const MAX_MB = 8

export function MilestoneForm({ orderId }: { orderId: string }) {
  const router = useRouter()
  const [title, setTitle] = React.useState("")
  const [note, setNote] = React.useState("")
  const [photos, setPhotos] = React.useState<string[]>([])
  const [uploading, setUploading] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  async function upload(files: FileList) {
    setUploading(true)
    try {
      const next = [...photos]
      for (const file of Array.from(files)) {
        if (next.length >= 6) {
          toast.error("Up to 6 photos per milestone.")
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
        form.set("kind", "milestone")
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

  async function post() {
    if (busy) return
    if (title.trim().length < 3) {
      toast.error("Give the milestone a short title (3+ characters).")
      return
    }
    if (photos.length === 0) {
      toast.error("Add at least one progress photo.")
      return
    }
    setBusy(true)
    try {
      const res = await postMilestoneAction(orderId, {
        title: title.trim(),
        note: note.trim() || undefined,
        photos,
      })
      if (res.ok) {
        toast.success("Milestone posted — the customer can see the photos now")
        setTitle("")
        setNote("")
        setPhotos([])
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
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void post()
      }}
    >
      <Field label="Milestone title" htmlFor="ms-title">
        <Input
          id="ms-title"
          value={title}
          onChange={(e) => setTitle(e.target.value.slice(0, 80))}
          placeholder="e.g. Fabric cut & first fitting shell"
        />
      </Field>
      <Field label="Note (optional)" htmlFor="ms-note">
        <Textarea
          id="ms-note"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 500))}
          placeholder="Anything worth saying about this stage"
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
          disabled={uploading || photos.length >= 6}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={ImageAdd01Icon} className="size-4" aria-hidden="true" />
          )}
          {photos.length >= 6 ? "Photo limit reached" : `Add photos (${photos.length}/6)`}
        </Button>
        {photos.length > 0 ? (
          <ul className="flex flex-wrap gap-2">
            {photos.map((url) => (
              <li key={url} className="relative">
                { }
                <img
                  src={url}
                  alt="Progress photo to attach"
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
            Progress photos are visible only to you and this customer.
          </p>
        )}
      </div>

      <Button type="submit" disabled={busy || uploading} aria-busy={busy}>
        {busy ? <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" /> : null}
        Post milestone
      </Button>
    </form>
  )
}
