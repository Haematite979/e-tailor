"use client"

/**
 * Admin KYC review panel (Step 5, spec 3.12).
 *
 * Side-by-side ID document and selfie (signed, expiring URLs), the
 * application context, and the two rulings:
 *  - Approve: one deliberate click (confirm step to prevent slips)
 *  - Reject: reason code (required) + note, per the spec's reason codes
 * Double-submit protection on both; every action is audit-logged
 * server-side and the queue is revalidated on success.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { KYC_REJECT_REASONS } from "@/lib/kyc"
import { approveKycAction, rejectKycAction } from "@/app/actions/admin-kyc"
import { HugeiconsIcon } from "@hugeicons/react"
import { Cancel01Icon, File01Icon, ShieldCheckIcon, Tick02Icon } from "@hugeicons/core-free-icons"

export type KycContext = {
  applicant: string | null
  phone: string | null
  address: string | null
  coordinates: string | null
  radiusKm: number | null
  categories: string
  bank: string | null
  portfolioCount: number
  bio: string
}

export function KycReviewPanel({
  kycId,
  businessName,
  idDocUrl,
  selfieUrl,
  context,
}: {
  kycId: string
  businessName: string
  idDocUrl: string
  selfieUrl: string
  context: KycContext
}) {
  const router = useRouter()
  const [busy, setBusy] = React.useState(false)
  const [confirmOpen, setConfirmOpen] = React.useState(false)
  const [rejectOpen, setRejectOpen] = React.useState(false)
  const [rejectCode, setRejectCode] = React.useState("")
  const [rejectNote, setRejectNote] = React.useState("")
  const [rejectError, setRejectError] = React.useState<string | null>(null)

  async function approve() {
    setBusy(true)
    const res = await approveKycAction(kycId)
    setBusy(false)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success(`${businessName} is verified and live`)
    setConfirmOpen(false)
    router.push("/admin/kyc")
    router.refresh()
  }

  async function reject() {
    if (!rejectCode) {
      setRejectError("Pick a reason code — it's what the tailor sees.")
      return
    }
    setBusy(true)
    const res = await rejectKycAction({ kycId, code: rejectCode, note: rejectNote })
    setBusy(false)
    if (!res.ok) {
      setRejectError(res.error)
      return
    }
    toast.success(`Rejected — ${businessName} can update and resubmit`)
    setRejectOpen(false)
    router.push("/admin/kyc")
    router.refresh()
  }

  const contextRows: { label: string; value: string }[] = [
    { label: "Applicant", value: context.applicant ?? "—" },
    { label: "Phone", value: context.phone ?? "—" },
    { label: "Workshop", value: context.address ?? "—" },
    { label: "Coordinates", value: context.coordinates ?? "—" },
    { label: "Service radius", value: context.radiusKm != null ? `${context.radiusKm} km` : "—" },
    { label: "Categories", value: context.categories || "—" },
    { label: "Payout account", value: context.bank ?? "—" },
    { label: "Portfolio photos", value: String(context.portfolioCount) },
  ]

  return (
    <div className="flex flex-col gap-4">
      {/* Side-by-side documents (spec 3.12) */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-small">
              <HugeiconsIcon icon={File01Icon} className="size-4 text-muted-foreground" aria-hidden="true" />
              ID document
            </CardTitle>
          </CardHeader>
          <CardContent>
            <DocFigure url={idDocUrl} label="ID document" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-small">
              <HugeiconsIcon icon={Tick02Icon} className="size-4 text-muted-foreground" aria-hidden="true" />
              Selfie
            </CardTitle>
          </CardHeader>
          <CardContent>
            <DocFigure url={selfieUrl} label="Selfie" />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-small">Application</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-small text-muted-foreground">{context.bio}</p>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
            {contextRows.map((row) => (
              <div key={row.label} className="flex flex-col">
                <dt className="text-small text-muted-foreground">{row.label}</dt>
                <dd className="text-small font-medium text-foreground">{row.value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      {/* Rulings */}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button variant="secondary" onClick={() => setRejectOpen(true)} disabled={busy}>
          <HugeiconsIcon icon={Cancel01Icon} className="size-4" aria-hidden="true" />
          Reject
        </Button>
        <Button onClick={() => setConfirmOpen(true)} disabled={busy}>
          <HugeiconsIcon icon={ShieldCheckIcon} className="size-4" aria-hidden="true" />
          Approve &amp; verify
        </Button>
      </div>

      {/* Approve confirmation */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Verify {businessName}?</DialogTitle>
            <DialogDescription>
              Their studio goes live immediately, they get the Verified badge,
              and they can receive orders. You can still suspend them later.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={() => void approve()} loading={busy} disabled={busy}>
              Yes, verify
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject with reason codes */}
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject {businessName}&apos;s application</DialogTitle>
            <DialogDescription>
              The reason code and note are shown to the tailor so they can fix
              and resubmit.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-4">
            <Field label="Reason" error={rejectError ?? undefined}>
              <div className="flex flex-col gap-2" role="radiogroup" aria-label="Rejection reason">
                {KYC_REJECT_REASONS.map((r) => (
                  <label
                    key={r.code}
                    className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-small ${
                      rejectCode === r.code
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border bg-surface text-muted-foreground hover:bg-surface-hover"
                    }`}
                  >
                    <input
                      type="radio"
                      name="reject-reason"
                      value={r.code}
                      checked={rejectCode === r.code}
                      onChange={() => {
                        setRejectCode(r.code)
                        setRejectError(null)
                      }}
                      disabled={busy}
                      className="accent-primary"
                    />
                    {r.label}
                  </label>
                ))}
              </div>
            </Field>
            <Field label="Note to the tailor (optional)">
              <textarea
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value.slice(0, 300))}
                rows={3}
                disabled={busy}
                placeholder="e.g. The name on the ID doesn't match the account name — resubmit with your NIN slip."
                className="field-sizing-content min-h-20 w-full rounded-md border border-border bg-surface px-3 py-2 text-body text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none disabled:opacity-50"
              />
            </Field>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejectOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => void reject()} loading={busy} disabled={busy}>
              Reject application
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function DocFigure({ url, label }: { url: string; label: string }) {
  const isPdf = url.includes(".pdf?")
  return isPdf ? (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="pressable flex min-h-48 flex-col items-center justify-center gap-2 rounded-md border border-border bg-surface-2 p-6 text-center hover:bg-surface-hover"
    >
      <HugeiconsIcon icon={File01Icon} className="size-8 text-muted-foreground" aria-hidden="true" />
      <span className="text-small font-medium text-foreground">Open PDF document</span>
      <span className="text-small text-muted-foreground">Link expires in 10 minutes</span>
    </a>
  ) : (
     
    <img
      src={url}
      alt={label}
      className="max-h-96 w-full rounded-md border border-border bg-surface-2 object-contain"
    />
  )
}
