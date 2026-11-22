"use client"

/**
 * Dispute thread message form (Step 14, spec 3.9 "both can add
 * evidence"). Used by the customer, the tailor, and the admin (whose
 * posts render as platform notes) — the action decides membership and
 * derives the role structurally.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { addDisputeMessageAction } from "@/app/actions/disputes"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, ImageAdd01Icon, LoaderCircleIcon, Sent02Icon } from "@hugeicons/core-free-icons"

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"]
const MAX_MB = 8
const MAX_PHOTOS = 4

export function DisputeMessageForm({
  disputeId,
  viewerRole,
}: {
  disputeId: string
  viewerRole: "CUSTOMER" | "TAILOR" | "ADMIN"
}) {
  const router = useRouter()
  const [body, setBody] = React.useState("")
  const [photos, setPhotos] = React.useState<string[]>([])
  const [uploading, setUploading] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  const placeholder =
    viewerRole === "ADMIN"
      ? "Add a platform note to the thread (both sides will see it)…"
      : viewerRole === "TAILOR"
        ? "Give your side of the story — what happened, and what you propose…"
        : "Add to your case — more detail or new evidence…"

  async function upload(files: FileList) {
    setUploading(true)
    try {
      const next = [...photos]
      for (const file of Array.from(files)) {
        if (next.length >= MAX_PHOTOS) {
          toast.error(`Up to ${MAX_PHOTOS} photos per message.`)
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
        form.set("kind", "dispute")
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
    const trimmed = body.trim()
    if (trimmed.length === 0 && photos.length === 0) {
      toast.error("Write something or attach a photo.")
      return
    }
    setBusy(true)
    try {
      const res = await addDisputeMessageAction(disputeId, { body: trimmed, photos })
      if (res.ok) {
        setBody("")
        setPhotos([])
        toast.success(viewerRole === "ADMIN" ? "Note added." : "Added to the dispute thread.")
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
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Textarea
        rows={3}
        value={body}
        onChange={(e) => setBody(e.target.value.slice(0, 2000))}
        placeholder={placeholder}
        aria-label={viewerRole === "ADMIN" ? "Platform note" : "Message to the dispute thread"}
      />
      <div className="flex flex-wrap items-center gap-2">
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
          disabled={uploading || photos.length >= MAX_PHOTOS || busy}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={ImageAdd01Icon} className="size-4" aria-hidden="true" />
          )}
          {photos.length >= MAX_PHOTOS ? "Photo limit" : `Evidence (${photos.length}/${MAX_PHOTOS})`}
        </Button>
        <Button type="submit" size="sm" disabled={busy || uploading} aria-busy={busy}>
          {busy ? (
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <HugeiconsIcon icon={Sent02Icon} className="size-4" aria-hidden="true" />
          )}
          {viewerRole === "ADMIN" ? "Post note" : "Post to thread"}
        </Button>
        {photos.length > 0 ? (
          <ul className="flex flex-wrap gap-2">
            {photos.map((url) => (
              <li key={url} className="relative">
                <img
                  src={url}
                  alt="Evidence photo to attach"
                  className="size-12 rounded-md border border-border object-cover"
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
        ) : null}
      </div>
    </form>
  )
}
