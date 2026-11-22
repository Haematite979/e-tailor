"use client"

/**
 * Tailor onboarding wizard (Step 5, spec 3.1 + Section 10).
 *
 * Six steps, each persisted server-side on "Continue" so a refresh (or a
 * week offline) resumes exactly where the tailor stopped. Steps slide
 * 200ms ease-out in the direction of travel (.form-step); keyboard
 * users still get instant focus (no animation traps). Validation runs
 * inline on blur client-side and authoritatively server-side.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { MapPicker, type Pin } from "@/components/onboarding/map-picker"
import { UploadSlot } from "@/components/onboarding/upload-slot"
import { NG_BANKS } from "@/lib/banks"
import { DAY_LABELS, parseRejection, type WorkingHours } from "@/lib/kyc"
import {
  addPortfolioItemAction,
  removePortfolioItemAction,
  saveBankAction,
  saveBasicsAction,
  saveKycAction,
  saveLocationAction,
  submitForReviewAction,
  updatePortfolioCaptionAction,
} from "@/app/actions/onboarding"
import { HugeiconsIcon } from "@hugeicons/react"
import {
  Add01Icon,
  Alert01Icon,
  ArrowLeft02Icon,
  Camera01Icon,
  FileCheckIcon,
  InformationCircleIcon,
  Location01Icon,
  LockKeyholeIcon,
  ScissorsIcon,
  Tick02Icon,
  TrashIcon,
} from "@hugeicons/core-free-icons"

type Category = { id: string; name: string; slug: string }
type PortfolioItem = { id: string; image: string; caption: string }

export type WizardInitial = {
  businessName: string
  bio: string
  categoryIds: string[]
  address: string
  pin: Pin | null
  radiusKm: number | null
  workingHours: WorkingHours
  portfolio: PortfolioItem[]
  kycIdDocUrl: string | null
  kycSelfieUrl: string | null
  kycStatus: "DRAFT" | "PENDING" | "APPROVED" | "REJECTED" | null
  kycRejection: string | null
  bank: { bankCode: string; accountNumberLast4: string } | null
  status: "DRAFT" | "PENDING_REVIEW" | "ACTIVE" | "SUSPENDED" | "REJECTED"
}

const STEPS = [
  { key: "basics", label: "Shop identity", icon: ScissorsIcon },
  { key: "location", label: "Location & hours", icon: Location01Icon },
  { key: "portfolio", label: "Portfolio", icon: Camera01Icon },
  { key: "kyc", label: "ID verification", icon: FileCheckIcon },
  { key: "bank", label: "Payout account", icon: LockKeyholeIcon },
  { key: "review", label: "Review & submit", icon: Tick02Icon },
] as const

const DEFAULT_HOURS: WorkingHours = {
  mon: { open: "09:00", close: "18:00" },
  tue: { open: "09:00", close: "18:00" },
  wed: { open: "09:00", close: "18:00" },
  thu: { open: "09:00", close: "18:00" },
  fri: { open: "09:00", close: "18:00" },
  sat: null,
  sun: null,
}

const MIN_PORTFOLIO = 5

export function OnboardingWizard({
  categories,
  initial,
  userName,
}: {
  categories: Category[]
  initial: WizardInitial
  userName: string | null
}) {
  const router = useRouter()

  const [step, setStep] = React.useState(0)
  const [dir, setDir] = React.useState<"forward" | "back">("forward")
  const [saving, setSaving] = React.useState(false)

  // Step 1 state
  const [businessName, setBusinessName] = React.useState(initial.businessName)
  const [bio, setBio] = React.useState(initial.bio)
  const [picked, setPicked] = React.useState<Set<string>>(new Set(initial.categoryIds))

  // Step 2 state
  const [address, setAddress] = React.useState(initial.address)
  const [pin, setPin] = React.useState<Pin | null>(initial.pin)
  const [radiusKm, setRadiusKm] = React.useState<string>(String(initial.radiusKm ?? 10))
  const [hours, setHours] = React.useState<WorkingHours>(
    Object.keys(initial.workingHours ?? {}).length ? initial.workingHours : DEFAULT_HOURS,
  )

  // Step 3 state
  const [portfolio, setPortfolio] = React.useState<PortfolioItem[]>(initial.portfolio)
  const portfolioInputRef = React.useRef<HTMLInputElement>(null)
  const [uploadingPortfolio, setUploadingPortfolio] = React.useState(false)
  // Step 4 state
  const [idDocUrl, setIdDocUrl] = React.useState<string | null>(initial.kycIdDocUrl)
  const [selfieUrl, setSelfieUrl] = React.useState<string | null>(initial.kycSelfieUrl)

  // Step 5 state
  const [bankCode, setBankCode] = React.useState(initial.bank?.bankCode ?? "")
  const [accountNumber, setAccountNumber] = React.useState("")
  const [accountName, setAccountName] = React.useState(userName ?? "")

  // Step 6 state
  const [termsOpen, setTermsOpen] = React.useState(false)
  const [agreed, setAgreed] = React.useState(false)

  // Field errors per step: { [field]: message }
  const [errors, setErrors] = React.useState<Record<string, string>>({})

  const rejected =
    initial.status === "REJECTED" && initial.kycRejection
      ? parseRejection(initial.kycRejection)
      : null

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
    if (businessName.trim().length < 3) {
      setError("businessName", "Business name needs at least 3 characters.")
      ok = false
    }
    if (bio.trim().length < 40) {
      setError("bio", "Tell customers a bit more — at least 40 characters.")
      ok = false
    }
    if (picked.size === 0) {
      setError("categoryIds", "Pick at least one category.")
      ok = false
    }
    return ok
  }

  async function continueBasics() {
    if (!validateBasics()) return
    setSaving(true)
    const res = await saveBasicsAction({
      businessName: businessName.trim(),
      bio: bio.trim(),
      categoryIds: [...picked],
    })
    setSaving(false)
    if (!res.ok) {
      setError(res.field ?? "form", res.error)
      return
    }
    toast.success("Shop identity saved")
    go(1)
  }

  // ------------------------------------------------------------------ step 2

  async function continueLocation() {
    let ok = true
    if (address.trim().length < 5) {
      setError("address", "Where is your workshop?")
      ok = false
    }
    if (!pin) {
      setError("pin", "Drop the pin on the map so customers find you.")
      ok = false
    }
    const radius = Number(radiusKm)
    if (!Number.isInteger(radius) || radius < 1 || radius > 100) {
      setError("radiusKm", "Service radius is 1–100 km.")
      ok = false
    }
    if (!ok) return

    setSaving(true)
    const res = await saveLocationAction({
      address: address.trim(),
      lat: pin!.lat,
      lng: pin!.lng,
      radiusKm: radius,
      workingHours: hours,
    })
    setSaving(false)
    if (!res.ok) {
      setError(res.field ?? "form", res.error)
      return
    }
    toast.success("Location saved")
    go(2)
  }

  // ------------------------------------------------------------------ step 3

  async function uploadPortfolio(files: FileList) {
    setError("portfolio", "")
    const supported = ["image/jpeg", "image/png", "image/webp"]
    const batch = [...files].slice(0, MIN_PORTFOLIO * 2)
    if (batch.length === 0) return

    setUploadingPortfolio(true)
    let added = 0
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
        form.set("kind", "portfolio")
        const res = await fetch("/api/uploads", { method: "POST", body: form })
        const data = (await res.json()) as { url?: string; error?: string }
        if (!res.ok || !data.url) {
          toast.error(data.error ?? `${file.name}: upload failed.`)
          continue
        }
        const saved = await addPortfolioItemAction({ url: data.url, caption: "" })
        if (saved.ok) {
          setPortfolio((prev) => [...prev, { id: saved.id, image: data.url!, caption: "" }])
          added++
        } else {
          toast.error(saved.error)
        }
      } catch {
        toast.error(`${file.name}: network problem during upload.`)
      }
    }
    setUploadingPortfolio(false)
    if (added > 0) toast.success(`${added} photo${added > 1 ? "s" : ""} added`)
  }

  async function removePortfolio(id: string) {
    const res = await removePortfolioItemAction(id)
    if (res.ok) {
      setPortfolio((prev) => prev.filter((p) => p.id !== id))
    } else {
      toast.error(res.error)
    }
  }

  async function saveCaption(item: PortfolioItem, caption: string) {
    const res = await updatePortfolioCaptionAction({ id: item.id, caption })
    if (!res.ok) toast.error(res.error)
  }

  // ------------------------------------------------------------------ step 4

  /**
   * Persist KYC references the moment a file lands, not just on
   * Continue — a refresh after uploading must never lose them (Section
   * 10: persist state). Saves whatever exists so far.
   */
  async function persistKyc(nextIdDoc: string | null, nextSelfie: string | null) {
    const res = await saveKycAction({ idDocUrl: nextIdDoc, selfieUrl: nextSelfie })
    if (!res.ok) {
      toast.error(res.error)
    }
  }

  async function continueKyc() {
    if (!idDocUrl) {
      setError("idDocUrl", "Upload the front of your ID document.")
      return
    }
    if (!selfieUrl) {
      setError("selfieUrl", "Upload a clear selfie.")
      return
    }
    toast.success("Documents saved — they stay private")
    go(4)
  }

  // ------------------------------------------------------------------ step 5

  async function continueBank() {
    let ok = true
    if (!bankCode) {
      setError("bankCode", "Pick your bank.")
      ok = false
    }
    if (!/^\d{10}$/.test(accountNumber)) {
      setError("accountNumber", "Nigerian account numbers are 10 digits.")
      ok = false
    }
    if (accountName.trim().length < 3) {
      setError("accountName", "Enter the account name exactly as the bank holds it.")
      ok = false
    }
    if (!ok) return

    setSaving(true)
    const res = await saveBankAction({
      bankCode,
      accountNumber,
      accountName: accountName.trim(),
    })
    setSaving(false)
    if (!res.ok) {
      setError(res.field ?? "form", res.error)
      return
    }
    toast.success("Payout account saved")
    go(5)
  }

  // ------------------------------------------------------------------ step 6

  async function submit() {
    if (!agreed) {
      setError("terms", "Please agree to the Tailor Agreement to continue.")
      return
    }
    setSaving(true)
    const res = await submitForReviewAction()
    setSaving(false)
    if (!res.ok) {
      setError("form", res.error)
      if (res.field === "portfolio") toast.error(res.error)
      return
    }
    toast.success("Application submitted — we'll review it within 24 hours")
    router.push("/studio")
    router.refresh()
  }

  // ------------------------------------------------------------------ render

  return (
    <div className="flex w-full flex-col gap-6">
      {rejected ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-md border border-warning/40 bg-warning/10 p-4"
        >
          <HugeiconsIcon icon={Alert01Icon} className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
          <div className="text-small">
            <p className="font-semibold text-foreground">
              Your last application was rejected
            </p>
            <p className="text-muted-foreground">{rejected.note || rejected.code}</p>
            <p className="mt-1 text-muted-foreground">
              Update whatever the reviewer flagged and submit again.
            </p>
          </div>
        </div>
      ) : null}

      {/* Progress header */}
      <nav aria-label="Onboarding progress">
        <p className="sr-only">{`Step ${step + 1} of ${STEPS.length}: ${STEPS[step].label}`}</p>
        <ol className="flex items-center gap-1.5">
          {STEPS.map((s, i) => (
            <li key={s.key} className="flex-1">
              <div
                aria-current={i === step ? "step" : undefined}
                title={s.label}
                className={`h-1.5 rounded-full transition-colors duration-150 ${
                  i < step
                    ? "bg-primary"
                    : i === step
                      ? "bg-primary"
                      : "bg-surface-2"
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
        <div
          key="step-0"
          data-dir={dir}
          className="form-step flex flex-col gap-5"
        >
          <Field
            label="Business name"
            hint="This is how customers see your studio."
            error={errors.businessName || undefined}
          >
            <Input
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              onBlur={() => businessName.trim() && businessName.trim().length < 3 && setError("businessName", "Business name needs at least 3 characters.")}
              autoComplete="organization"
              disabled={saving}
              required
            />
          </Field>

          <Field
            label="About your studio"
            hint={`${bio.trim().length}/1000 — what you sew, your experience, your finishing.`}
            error={errors.bio || undefined}
          >
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value.slice(0, 1000))}
              onBlur={() => bio.trim().length < 40 && setError("bio", "Tell customers a bit more — at least 40 characters.")}
              rows={5}
              disabled={saving}
              className="field-sizing-content min-h-28 w-full rounded-md border border-border bg-surface px-3 py-2 text-body text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none disabled:opacity-50"
              required
            />
          </Field>

          <Field
            label="What do you sew?"
            hint="Pick every category you offer."
            error={errors.categoryIds || undefined}
          >
            <div className="flex flex-wrap gap-2" role="group" aria-label="Categories">
              {categories.map((c) => {
                const on = picked.has(c.id)
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setPicked((prev) => {
                        const next = new Set(prev)
                        if (on) next.delete(c.id)
                        else next.add(c.id)
                        return next
                      })
                      setError("categoryIds", "")
                    }}
                    className={`pressable min-h-11 rounded-full border px-4 text-small font-medium ${
                      on
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-border bg-surface text-muted-foreground hover:bg-surface-hover"
                    }`}
                  >
                    {on ? <HugeiconsIcon icon={Tick02Icon} className="mr-1.5 inline size-3.5" aria-hidden="true" /> : null}
                    {c.name}
                  </button>
                )
              })}
            </div>
          </Field>

          <Button size="lg" loading={saving} disabled={saving} onClick={() => void continueBasics()}>
            Continue
          </Button>
        </div>
      ) : null}

      {/* ---------------------------------------------------------------- 2 */}
      {STEPS[step].key === "location" ? (
        <div
          key="step-1"
          data-dir={dir}
          className="form-step flex flex-col gap-5"
        >
          <Field label="Workshop address" error={errors.address || undefined}>
            <Input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              autoComplete="street-address"
              disabled={saving}
              required
            />
          </Field>

          <Field
            label="Map pin"
            hint="Search, or click the map. Drag the marker to fine-tune."
            error={errors.pin || undefined}
          >
            <MapPicker value={pin} onChange={setPin} disabled={saving} />
          </Field>

          <Field
            label="Service radius"
            hint="How far you deliver or pick up (km)."
            error={errors.radiusKm || undefined}
          >
            <div className="flex items-center gap-3">
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={100}
                value={radiusKm}
                onChange={(e) => setRadiusKm(e.target.value)}
                className="w-24 text-center tabular-nums"
                disabled={saving}
                required
              />
              <span className="text-body text-muted-foreground">km around your pin</span>
            </div>
          </Field>

          <Field label="Working hours" hint="When you accept calls and fittings.">
            <ul className="flex flex-col divide-y divide-border rounded-md border border-border bg-surface">
              {DAY_LABELS.map(({ key, label }) => {
                const slot = hours[key] ?? null
                return (
                  <li key={key} className="flex items-center gap-3 px-3 py-2">
                    <span className="w-20 shrink-0 text-small font-medium text-foreground">
                      {label}
                    </span>
                    <Switch
                      checked={slot !== null}
                      onCheckedChange={(open) =>
                        setHours((prev) => ({
                          ...prev,
                          [key]: open
                            ? (prev[key] ?? { open: "09:00", close: "18:00" })
                            : null,
                        }))
                      }
                      disabled={saving}
                      aria-label={`${label} open`}
                    />
                    {slot ? (
                      <span className="ml-auto flex items-center gap-2">
                        <input
                          type="time"
                          value={slot.open}
                          onChange={(e) =>
                            setHours((prev) => ({
                              ...prev,
                              [key]: { open: e.target.value, close: slot.close },
                            }))
                          }
                          disabled={saving}
                          aria-label={`${label} opens`}
                          className="h-11 rounded-md border border-border bg-surface px-2 text-small tabular-nums focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none"
                        />
                        <span className="text-small text-muted-foreground">to</span>
                        <input
                          type="time"
                          value={slot.close}
                          onChange={(e) =>
                            setHours((prev) => ({
                              ...prev,
                              [key]: { open: slot.open, close: e.target.value },
                            }))
                          }
                          disabled={saving}
                          aria-label={`${label} closes`}
                          className="h-11 rounded-md border border-border bg-surface px-2 text-small tabular-nums focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none"
                        />
                      </span>
                    ) : (
                      <span className="ml-auto text-small text-muted-foreground">Closed</span>
                    )}
                  </li>
                )
              })}
            </ul>
          </Field>

          <Button size="lg" loading={saving} disabled={saving} onClick={() => void continueLocation()}>
            Continue
          </Button>
        </div>
      ) : null}

      {/* ---------------------------------------------------------------- 3 */}
      {STEPS[step].key === "portfolio" ? (
        <div
          key="step-2"
          data-dir={dir}
          className="form-step flex flex-col gap-5"
        >
          <input
            ref={portfolioInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void uploadPortfolio(e.target.files)
              e.target.value = ""
            }}
            disabled={uploadingPortfolio || saving}
          />

          <button
            type="button"
            onClick={() => portfolioInputRef.current?.click()}
            disabled={uploadingPortfolio || saving}
            className="pressable flex min-h-28 w-full flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed border-border bg-surface-2 p-4 text-center hover:bg-surface-hover disabled:opacity-60"
          >
            <HugeiconsIcon icon={Add01Icon} className="size-6 text-muted-foreground" aria-hidden="true" />
            <span className="text-small font-medium text-foreground">
              {uploadingPortfolio ? "Uploading…" : "Add photos"}
            </span>
            <span className="text-small text-muted-foreground">
              JPG, PNG or WebP up to 8MB — {portfolio.length}/{MIN_PORTFOLIO} minimum
            </span>
          </button>

          {portfolio.length < MIN_PORTFOLIO ? (
            <p className="flex items-center gap-1.5 text-small text-muted-foreground" role="status">
              <HugeiconsIcon icon={InformationCircleIcon} className="size-3.5 shrink-0" aria-hidden="true" />
              Add at least {MIN_PORTFOLIO - portfolio.length} more{" "}
              {MIN_PORTFOLIO - portfolio.length === 1 ? "photo" : "photos"} before submitting.
            </p>
          ) : null}

          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {portfolio.map((item) => (
              <li key={item.id} className="group relative flex flex-col gap-1.5">
                { }
                <img
                  src={item.image}
                  alt={item.caption || "Portfolio photo"}
                  className="aspect-square w-full rounded-md border border-border object-cover"
                  loading="lazy"
                />
                <button
                  type="button"
                  onClick={() => void removePortfolio(item.id)}
                  disabled={saving}
                  aria-label="Remove photo"
                  className="pressable absolute right-1.5 top-1.5 flex size-11 items-center justify-center rounded-full bg-surface/95 text-muted-foreground shadow-sm hover:text-destructive"
                >
                  <HugeiconsIcon icon={TrashIcon} className="size-4" aria-hidden="true" />
                </button>
                <input
                  type="text"
                  defaultValue={item.caption}
                  placeholder="Caption (optional)"
                  maxLength={200}
                  onBlur={(e) => void saveCaption(item, e.target.value)}
                  disabled={saving}
                  aria-label={`Caption for photo ${portfolio.indexOf(item) + 1}`}
                  className="h-11 w-full rounded-md border border-border bg-surface px-2 text-small text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none"
                />
              </li>
            ))}
          </ul>

          {errors.portfolio ? (
            <p className="text-small text-destructive" role="alert">
              {errors.portfolio}
            </p>
          ) : null}

          <Button
            size="lg"
            loading={saving}
            disabled={saving || uploadingPortfolio}
            onClick={() => go(3)}
          >
            Continue
          </Button>
        </div>
      ) : null}

      {/* ---------------------------------------------------------------- 4 */}
      {STEPS[step].key === "kyc" ? (
        <div
          key="step-3"
          data-dir={dir}
          className="form-step flex flex-col gap-5"
        >
          <div className="flex items-start gap-2.5 rounded-md border border-border bg-surface-2 p-3 text-small text-muted-foreground">
            <HugeiconsIcon icon={LockKeyholeIcon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>
              Documents are stored privately with expiring links. Only the
              admin reviewing your application can open them, and every view
              is logged. We never share them with customers.
            </p>
          </div>

          <UploadSlot
            label="ID document"
            hint="NIN slip, voter's card, driver's licence or international passport — photo or PDF."
            accept="image/jpeg,image/png,image/webp,application/pdf"
            allowPdf
            maxMb={10}
            value={idDocUrl}
            onUploaded={(url) => {
              setIdDocUrl(url)
              setError("idDocUrl", "")
              void persistKyc(url, selfieUrl)
            }}
            disabled={saving}
          />
          {errors.idDocUrl ? (
            <p className="text-small text-destructive" role="alert">
              {errors.idDocUrl}
            </p>
          ) : null}

          <UploadSlot
            label="Selfie"
            hint="A clear, recent photo of your face — no hats or sunglasses."
            accept="image/jpeg,image/png,image/webp"
            allowPdf={false}
            maxMb={10}
            value={selfieUrl}
            onUploaded={(url) => {
              setSelfieUrl(url)
              setError("selfieUrl", "")
              void persistKyc(idDocUrl, url)
            }}
            disabled={saving}
          />
          {errors.selfieUrl ? (
            <p className="text-small text-destructive" role="alert">
              {errors.selfieUrl}
            </p>
          ) : null}

          <Button size="lg" loading={saving} disabled={saving} onClick={() => void continueKyc()}>
            Continue
          </Button>
        </div>
      ) : null}

      {/* ---------------------------------------------------------------- 5 */}
      {STEPS[step].key === "bank" ? (
        <div
          key="step-4"
          data-dir={dir}
          className="form-step flex flex-col gap-5"
        >
          <div className="flex items-start gap-2.5 rounded-md border border-border bg-surface-2 p-3 text-small text-muted-foreground">
            <HugeiconsIcon icon={InformationCircleIcon} className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>
              Escrow releases to this account after customers confirm
              delivery. We'll name-verify it with our payment provider before
              your first payout.
            </p>
          </div>

          <Field label="Bank" error={errors.bankCode || undefined}>
            <select
              value={bankCode}
              onChange={(e) => setBankCode(e.target.value)}
              disabled={saving}
              className="h-11 w-full appearance-none rounded-md border border-border bg-surface px-3 text-body text-foreground focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none disabled:opacity-50"
              required
            >
              <option value="">Select your bank…</option>
              {NG_BANKS.map((b) => (
                <option key={b.code} value={b.code}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>

          <Field
            label="Account number"
            hint="10 digits. Double-check it — payouts go here."
            error={errors.accountNumber || undefined}
          >
            <Input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="0123456789"
              value={accountNumber}
              onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, "").slice(0, 10))}
              disabled={saving}
              className="tabular-nums"
              required
            />
          </Field>

          <Field
            label="Account name"
            hint="Exactly as the bank holds it."
            error={errors.accountName || undefined}
          >
            <Input
              value={accountName}
              onChange={(e) => setAccountName(e.target.value)}
              autoComplete="name"
              disabled={saving}
              required
            />
          </Field>

          {initial.bank ? (
            <p className="text-small text-muted-foreground">
              On file: •••• {initial.bank.accountNumberLast4} —{" "}
              {NG_BANKS.find((b) => b.code === initial.bank?.bankCode)?.name ??
                initial.bank.bankCode}
              . Entering new details replaces it.
            </p>
          ) : null}

          <Button size="lg" loading={saving} disabled={saving} onClick={() => void continueBank()}>
            Continue
          </Button>
        </div>
      ) : null}

      {/* ---------------------------------------------------------------- 6 */}
      {STEPS[step].key === "review" ? (
        <div
          key="step-5"
          data-dir={dir}
          className="form-step flex flex-col gap-5"
        >
          <ReviewSummary
            businessName={businessName}
            bio={bio}
            pickedCategories={categories.filter((c) => picked.has(c.id)).map((c) => c.name)}
            address={address}
            pin={pin}
            radiusKm={Number(radiusKm)}
            hours={hours}
            portfolioCount={portfolio.length}
            hasIdDoc={Boolean(idDocUrl)}
            hasSelfie={Boolean(selfieUrl)}
            bankLabel={
              bankCode
                ? `${NG_BANKS.find((b) => b.code === bankCode)?.name} •••• ${accountNumber.slice(-4)}`
                : "—"
            }
          />

          <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-4">
            <label className="flex cursor-pointer items-start gap-3">
              <Checkbox
                checked={agreed}
                onCheckedChange={(v) => {
                  setAgreed(v === true)
                  setError("terms", "")
                }}
                disabled={saving}
                className="mt-0.5"
              />
              <span className="text-small text-foreground">
                I agree to the{" "}
                <Dialog open={termsOpen} onOpenChange={setTermsOpen}>
                  <DialogTrigger asChild>
                    <button
                      type="button"
                      className="font-medium text-primary underline underline-offset-2"
                    >
                      Tailor Agreement
                    </button>
                  </DialogTrigger>
                  <DialogContent className="max-w-lg">
                    <DialogHeader>
                      <DialogTitle>Tailor Agreement (summary)</DialogTitle>
                      <DialogDescription>
                        The full terms ship with the legal pages. This is the
                        part that affects how you get paid.
                      </DialogDescription>
                    </DialogHeader>
                    <div className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto text-small text-muted-foreground">
                      <p>
                        <strong className="text-foreground">Escrow.</strong>{" "}
                        Customers pay into escrow before work starts. Funds
                        release to your available balance when the customer
                        confirms delivery, or automatically after the
                        confirmation window closes.
                      </p>
                      <p>
                        <strong className="text-foreground">Commission.</strong>{" "}
                        Fitisha deducts a platform commission from each
                        completed order (shown per order before you accept).
                      </p>
                      <p>
                        <strong className="text-foreground">Cancellations.</strong>{" "}
                        Cancel before cutting starts: full refund. After
                        cutting starts: the customer may claim a refund
                        matching the unstarted work; repeated cancellations
                        hurt your performance score.
                      </p>
                      <p>
                        <strong className="text-foreground">Disputes.</strong>{" "}
                        Customers can dispute within a window after delivery.
                        Funds stay frozen in escrow while an admin reviews
                        evidence from both sides.
                      </p>
                      <p>
                        <strong className="text-foreground">Prohibited.</strong>{" "}
                        Taking payment off-platform, sharing contact details to
                        dodge escrow, or manipulating reviews leads to
                        suspension and forfeited balances.
                      </p>
                      <p>
                        <strong className="text-foreground">Your data.</strong>{" "}
                        KYC documents are stored privately with expiring links
                        and access logging, used only for verification and
                        payouts.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      className="self-end"
                      onClick={() => {
                        setAgreed(true)
                        setTermsOpen(false)
                        setError("terms", "")
                      }}
                    >
                      Agree and close
                    </Button>
                  </DialogContent>
                </Dialog>{" "}
                — escrow rules, payouts, cancellations and conduct.
              </span>
            </label>
            {errors.terms ? (
              <p className="text-small text-destructive" role="alert">
                {errors.terms}
              </p>
            ) : null}
          </div>

          {errors.form ? (
            <p className="text-small text-destructive" role="alert">
              {errors.form}
            </p>
          ) : null}

          <Button size="lg" loading={saving} disabled={saving} onClick={() => void submit()}>
            Submit for review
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

function ReviewSummary({
  businessName,
  bio,
  pickedCategories,
  address,
  pin,
  radiusKm,
  hours,
  portfolioCount,
  hasIdDoc,
  hasSelfie,
  bankLabel,
}: {
  businessName: string
  bio: string
  pickedCategories: string[]
  address: string
  pin: Pin | null
  radiusKm: number
  hours: WorkingHours
  portfolioCount: number
  hasIdDoc: boolean
  hasSelfie: boolean
  bankLabel: string
}) {
  const hoursText = DAY_LABELS.filter(({ key }) => hours[key])
    .map(({ key, label }) => `${label.slice(0, 3)} ${hours[key]!.open}–${hours[key]!.close}`)
    .join(" · ") || "No days set"

  const rows: { label: string; value: React.ReactNode; ok: boolean }[] = [
    { label: "Studio", value: businessName || "—", ok: Boolean(businessName) },
    { label: "Categories", value: pickedCategories.join(", ") || "—", ok: pickedCategories.length > 0 },
    { label: "Workshop", value: address || "—", ok: Boolean(address) },
    {
      label: "Pin",
      value: pin ? `${pin.lat.toFixed(4)}, ${pin.lng.toFixed(4)}` : "—",
      ok: Boolean(pin),
    },
    { label: "Service radius", value: `${radiusKm || "—"} km`, ok: radiusKm >= 1 },
    { label: "Hours", value: hoursText, ok: true },
    {
      label: "Portfolio",
      value: `${portfolioCount} photo${portfolioCount === 1 ? "" : "s"}`,
      ok: portfolioCount >= MIN_PORTFOLIO,
    },
    {
      label: "ID document",
      value: hasIdDoc ? "Uploaded" : "Missing",
      ok: hasIdDoc,
    },
    { label: "Selfie", value: hasSelfie ? "Uploaded" : "Missing", ok: hasSelfie },
    { label: "Payout account", value: bankLabel, ok: bankLabel !== "—" },
    {
      label: "Bio",
      value: bio.length > 90 ? `${bio.slice(0, 90)}…` : bio || "—",
      ok: bio.trim().length >= 40,
    },
  ]

  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-md border border-border bg-surface p-4 sm:grid-cols-2">
      {rows.map((r) => (
        <div key={r.label} className="flex flex-col">
          <dt className="text-small font-medium text-muted-foreground">{r.label}</dt>
          <dd className={`text-small ${r.ok ? "text-foreground" : "text-destructive"}`}>
            {r.value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
