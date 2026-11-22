"use client"

/**
 * Open-a-dispute step form (Step 14, spec Section 8 dispute flow: "step
 * form with evidence upload; calm tone; hold-to-confirm for final
 * submission").
 *
 * Two steps, one screen width, no drama:
 *   1. What went wrong — reason + optional evidence photos
 *   2. Review — a calm summary of what opening a dispute does (escrow
 *      freezes, the tailor gets to respond, a human at the platform
 *      rules) and the hold-to-confirm submission
 *
 * Photos upload immediately (kind=dispute, magic-byte sniffed, private
 * signed-URL bucket) and are referenced by the Dispute row the action
 * creates.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { openDisputeAction } from "@/app/actions/disputes"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { HoldConfirmButton } from "@/components/hold-confirm-button"
import { HugeiconsIcon } from "@hugeicons/react"
import { Alert01Icon, ArrowLeft02Icon, Cancel01Icon, ImageAdd01Icon, LoaderCircleIcon } from "@hugeicons/core-free-icons"

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"]
const MAX_MB = 8
const MAX_PHOTOS = 6

/**
 * Calm collapsed affordance shown on paid, in-work orders (spec Section 8:
 * "calm tone"). One quiet line — the step form only appears on request, so
 * the page doesn't lead with conflict while things are going well.
 */
export function DisputeOpener({
  orderId,
  tailorName,
  delivered,
}: {
  orderId: string
  tailorName: string
  /** Copy tweak: post-delivery disputes are about the received garment. */
  delivered: boolean
}) {
  const [open, setOpen] = React.useState(false)

  if (open) {
    return <OpenDisputeForm orderId={orderId} tailorName={tailorName} />
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-small text-muted-foreground">
        {delivered
          ? "Not right? You can open a dispute — the money stays in escrow while the platform reviews."
          : "If something goes wrong with this order, you can open a dispute at any point before the release window closes."}
      </p>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="self-start text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <HugeiconsIcon icon={Alert01Icon} className="size-4" aria-hidden="true" />
        Open a dispute
      </Button>
    </div>
  )
}

export function OpenDisputeForm({
  orderId,
  tailorName,
}: {
  orderId: string
  tailorName: string
}) {
  const router = useRouter()
  const [step, setStep] = React.useState<1 | 2>(1)
  const [reason, setReason] = React.useState("")
  const [photos, setPhotos] = React.useState<string[]>([])
  const [uploading, setUploading] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  async function upload(files: FileList) {
    setUploading(true)
    try {
      const next = [...photos]
      for (const file of Array.from(files)) {
        if (next.length >= MAX_PHOTOS) {
          toast.error(`Up to ${MAX_PHOTOS} photos.`)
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
    setBusy(true)
    try {
      const res = await openDisputeAction(orderId, { reason: reason.trim(), photos })
      if (res.ok) {
        toast.success("Dispute opened — the platform has been notified.")
        router.refresh()
      } else {
        toast.error(res.error)
        if (res.error.includes("can't be disputed") || res.error.includes("already open")) {
          setStep(1)
        }
      }
    } catch {
      toast.error("Network error — try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {step === 1 ? (
        <>
          <Field
            label="What went wrong?"
            htmlFor="dispute-reason"
            hint="Describe the problem plainly — the tailor sees this and can respond before the platform rules. 20 to 2000 characters."
          >
            <Textarea
              id="dispute-reason"
              rows={5}
              value={reason}
              onChange={(e) => setReason(e.target.value.slice(0, 2000))}
              placeholder="e.g. The delivered garment doesn't match the agreed measurements — the sleeves are 6cm short and the collar sits unevenly."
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
                : `Add evidence photos (${photos.length}/${MAX_PHOTOS})`}
            </Button>
            {photos.length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {photos.map((url) => (
                  <li key={url} className="relative">
                    <img
                      src={url}
                      alt="Evidence photo to attach"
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
                Optional but helpful — photos of the fit, the stitching, the fabric.
                Only you, the tailor and the platform can see them.
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              disabled={reason.trim().length < 20 || uploading}
              onClick={() => setStep(2)}
            >
              Continue
            </Button>
            {reason.trim().length > 0 && reason.trim().length < 20 ? (
              <p className="text-xs text-muted-foreground">
                {20 - reason.trim().length} more characters…
              </p>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-2 p-4">
            <p className="text-small font-medium text-foreground">Before you open this dispute</p>
            <ul className="flex flex-col gap-1.5 text-small text-muted-foreground">
              <li>
                The money stays in escrow — nothing moves until the platform
                rules. Neither you nor {tailorName} can be paid in the meantime.
              </li>
              <li>{tailorName} is shown your reason and photos and can respond with their side.</li>
              <li>A human at the platform reads both stories and rules: refund, partial refund, rework, or release.</li>
            </ul>
          </div>

          <div className="flex flex-col gap-2 rounded-md border border-border p-4">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Your reason
            </p>
            <p className="whitespace-pre-line text-small text-foreground">{reason.trim()}</p>
            {photos.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                + {photos.length} evidence photo{photos.length === 1 ? "" : "s"}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => setStep(1)}
            >
              <HugeiconsIcon icon={ArrowLeft02Icon} className="size-4" aria-hidden="true" />
              Back to edit
            </Button>
            <HoldConfirmButton
              label="Hold to open the dispute"
              holdLabel="Keep holding — opening the dispute…"
              confirmLabel="Dispute opened"
              onConfirm={() => void submit()}
              disabled={busy}
            />
          </div>
        </>
      )}
    </div>
  )
}
