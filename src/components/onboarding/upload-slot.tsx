"use client"

/**
 * Single-file upload slot (Step 5: KYC documents).
 *
 * Drag-drop or browse; uploads immediately to /api/uploads (kind=kyc),
 * shows a preview (image thumbnail or a PDF chip), and reports the
 * stored URL to the parent. Client-side checks mirror the server's
 * (type + size) so mistakes surface instantly (Section 10: inline
 * validation); the server remains the authority (Section 13).
 */
import * as React from "react"
import { HugeiconsIcon } from "@hugeicons/react"
import { File01Icon, Image01Icon, LoaderCircleIcon, Refresh03Icon } from "@hugeicons/core-free-icons"
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"]

export function UploadSlot({
  label,
  hint,
  accept,
  allowPdf,
  maxMb,
  value,
  onUploaded,
  disabled,
}: {
  label: string
  hint: string
  accept: string
  allowPdf: boolean
  maxMb: number
  /** Currently stored URL (resumed drafts), if any. */
  value: string | null
  onUploaded: (url: string) => void
  disabled?: boolean
}) {
  const inputRef = React.useRef<HTMLInputElement>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [dragOver, setDragOver] = React.useState(false)

  const isPdf = value?.endsWith(".pdf") ?? false
  const filled = Boolean(value)

  async function upload(file: File) {
    setError(null)
    const okType =
      IMAGE_TYPES.includes(file.type) || (allowPdf && file.type === "application/pdf")
    if (!okType) {
      setError(allowPdf ? "Use a JPG, PNG, WebP photo or a PDF." : "Use a JPG, PNG or WebP photo.")
      return
    }
    if (file.size > maxMb * 1024 * 1024) {
      setError(`That file is ${Math.round(file.size / 1024 / 1024)}MB — the limit is ${maxMb}MB.`)
      return
    }

    setBusy(true)
    try {
      const form = new FormData()
      form.set("file", file)
      form.set("kind", "kyc")
      const res = await fetch("/api/uploads", { method: "POST", body: form })
      const data = (await res.json()) as { url?: string; error?: string }
      if (!res.ok || !data.url) {
        setError(data.error ?? "Upload failed — try again.")
        return
      }
      onUploaded(data.url)
    } catch {
      setError("Network problem during upload — try again.")
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ""
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-small font-medium text-foreground">{label}</span>
      <div
        role="button"
        tabIndex={0}
        aria-label={`${label} — upload`}
        onClick={() => !disabled && !busy && inputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !disabled && !busy) {
            e.preventDefault()
            inputRef.current?.click()
          }
        }}
        onDragOver={(e) => {
          e.preventDefault()
          if (!disabled && !busy) setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          if (disabled || busy) return
          const file = e.dataTransfer.files?.[0]
          if (file) void upload(file)
        }}
        className={`flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed p-4 text-center transition-colors duration-150 ${
          dragOver
            ? "border-primary bg-primary/5"
            : filled
              ? "border-success/60 bg-success/5"
              : "border-border bg-surface-2 hover:bg-surface-hover"
        } ${disabled ? "pointer-events-none opacity-60" : ""}`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void upload(file)
          }}
          disabled={disabled || busy}
        />
        {busy ? (
          <>
            <HugeiconsIcon icon={LoaderCircleIcon} className="size-6 animate-spin text-muted-foreground" aria-hidden="true" />
            <span className="text-small text-muted-foreground">Uploading…</span>
          </>
        ) : filled && !isPdf ? (
          <>
            { }
            <img
              src={value!}
              alt=""
              className="max-h-28 rounded border border-border object-contain"
            />
            <span className="flex items-center gap-1.5 text-small text-muted-foreground">
              <HugeiconsIcon icon={Refresh03Icon} className="size-3.5" aria-hidden="true" />
              Replace
            </span>
          </>
        ) : filled && isPdf ? (
          <>
            <HugeiconsIcon icon={File01Icon} className="size-6 text-muted-foreground" aria-hidden="true" />
            <span className="text-small text-foreground">Document uploaded (PDF)</span>
            <span className="flex items-center gap-1.5 text-small text-muted-foreground">
              <HugeiconsIcon icon={Refresh03Icon} className="size-3.5" aria-hidden="true" />
              Replace
            </span>
          </>
        ) : (
          <>
            <HugeiconsIcon icon={Image01Icon} className="size-6 text-muted-foreground" aria-hidden="true" />
            <span className="text-small text-foreground">Browse or drop a file</span>
            <span className="text-small text-muted-foreground">{hint}</span>
          </>
        )}
      </div>
      {error ? (
        <p className="text-small text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}
