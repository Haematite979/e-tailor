"use client"

/**
 * Order panel for the service page (Step 6, spec Sections 6/9/3.5).
 *
 * Real today: package + add-on selection with a live total computed in
 * integer kobo, and the mobile sticky bar ("From ₦X — Order now", spec
 * Section 6 layout rule). The "How ordering works" dialog carries the
 * escrow trust copy (Section 6: "Your money is held safely until you
 * approve"). Checkout itself (measurements, fulfilment, payment) is
 * Step 8 of the build order — until it lands, signed-in customers see
 * the dialog; anonymous ones are sent to sign-in first (spec 3.1:
 * browse now, account at checkout) and come straight back (D-030).
 *
 * The page stays static/ISR: the session is probed client-side from the
 * NextAuth endpoint instead of reading cookies server-side.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { CheckIcon, InfoIcon, ShieldCheckIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { formatMoney, formatTurnaround } from "@/lib/format"
import type { ServiceAddon, ServicePackage } from "@/lib/listings"

type Choice = { packageId: string | null; addonIds: string[] }

export function OrderPanel({
  slug,
  title,
  basePriceMinor,
  turnaroundDays,
  revisionsIncluded,
  packages,
  addons,
}: {
  slug: string
  title: string
  basePriceMinor: number
  turnaroundDays: number
  revisionsIncluded: number
  packages: ServicePackage[]
  addons: ServiceAddon[]
}) {
  const router = useRouter()
  const [packageId, setPackageId] = React.useState<string | null>(packages[0]?.id ?? null)
  const [addonIds, setAddonIds] = React.useState<Set<string>>(new Set())
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [signedIn, setSignedIn] = React.useState<boolean | null>(null)

  React.useEffect(() => {
    let alive = true
    fetch("/api/auth/session")
      .then((res) => res.json())
      .then((session: { user?: unknown }) => {
        if (alive) setSignedIn(Boolean(session?.user))
      })
      .catch(() => alive && setSignedIn(false))
    return () => {
      alive = false
    }
  }, [])

  const selectedPackage = packages.find((p) => p.id === packageId) ?? null
  const packagePrice = selectedPackage?.priceMinor ?? basePriceMinor
  const packageDays = selectedPackage?.turnaroundDays ?? turnaroundDays
  const addonTotal = addons
    .filter((a) => addonIds.has(a.id))
    .reduce((sum, a) => sum + a.priceMinor, 0)
  const total = packagePrice + addonTotal // integer kobo only

  function toggleAddon(id: string, checked: boolean) {
    setAddonIds((prev) => {
      const next = new Set(prev)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function continueOrder() {
    if (signedIn === false) {
      // Anonymous: sign in, then land right back here (spec 3.1).
      router.push(`/signin?callbackUrl=${encodeURIComponent(`/services/${slug}`)}`)
      return
    }
    setDialogOpen(true)
  }

  return (
    <>
      <section
        id="order"
        aria-label={`Choose a package for ${title}`}
        className="flex flex-col gap-4"
      >
        {packages.length > 0 ? (
          <div role="radiogroup" aria-label="Package" className="flex flex-col gap-2">
            {packages.map((p) => {
              const selected = p.id === packageId
              return (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setPackageId(p.id)}
                  className={`pressable flex items-start justify-between gap-3 rounded-md border p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    selected
                      ? "border-accent bg-accent/5 ring-1 ring-accent/40"
                      : "border-border bg-surface"
                  }`}
                >
                  <span className="flex flex-col gap-1">
                    <span className="font-medium text-foreground">{p.name}</span>
                    <span className="text-small text-muted-foreground">{p.details}</span>
                    <span className="text-small text-muted-foreground">
                      {formatTurnaround(p.turnaroundDays)}
                    </span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <span className="tnum font-display text-h3 font-semibold text-foreground">
                      {formatMoney(p.priceMinor)}
                    </span>
                    {selected ? (
                      <span className="flex size-5 items-center justify-center rounded-full bg-accent text-accent-contrast">
                        <CheckIcon className="size-3" aria-hidden="true" />
                      </span>
                    ) : null}
                  </span>
                </button>
              )
            })}
            <button
              type="button"
              role="radio"
              aria-checked={packageId === null}
              onClick={() => setPackageId(null)}
              className={`pressable flex items-center justify-between gap-3 rounded-md border p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                packageId === null
                  ? "border-accent bg-accent/5 ring-1 ring-accent/40"
                  : "border-border bg-surface"
              }`}
            >
              <span className="flex flex-col gap-1">
                <span className="font-medium text-foreground">Base service</span>
                <span className="text-small text-muted-foreground">
                  As described — {revisionsIncluded} revision
                  {revisionsIncluded === 1 ? "" : "s"} included
                </span>
                <span className="text-small text-muted-foreground">
                  {formatTurnaround(turnaroundDays)}
                </span>
              </span>
              <span className="tnum font-display text-h3 font-semibold text-foreground">
                {formatMoney(basePriceMinor)}
              </span>
            </button>
          </div>
        ) : null}

        {addons.length > 0 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-small font-medium text-foreground">Add-ons</legend>
            {addons.map((a) => (
              <label
                key={a.id}
                className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md border border-border bg-surface p-3"
              >
                <span className="flex items-center gap-3">
                  <Checkbox
                    checked={addonIds.has(a.id)}
                    onCheckedChange={(checked) => toggleAddon(a.id, checked === true)}
                    aria-label={a.name}
                  />
                  <span className="text-small text-foreground">{a.name}</span>
                </span>
                <span className="tnum text-small font-medium text-foreground">
                  +{formatMoney(a.priceMinor)}
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}

        <div className="flex flex-col gap-1 rounded-md border border-border bg-surface-2 p-4">
          <p className="flex items-baseline justify-between gap-3">
            <span className="text-small text-muted-foreground">Your selection</span>
            <span className="tnum font-display text-h2 font-semibold text-foreground">
              {formatMoney(total)}
            </span>
          </p>
          <p className="text-small text-muted-foreground">
            {formatTurnaround(packageDays)} · escrow-protected
          </p>
        </div>

        <Button size="lg" className="hidden lg:flex" onClick={continueOrder}>
          <ShieldCheckIcon className="size-4" aria-hidden="true" />
          Order now — held in escrow
        </Button>

        <p className="hidden items-start gap-2 text-small text-muted-foreground lg:flex">
          <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
          Your money is held safely until you approve the finished work.
        </p>
      </section>

      {/* Mobile sticky bar (spec Section 6) */}
      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm lg:hidden">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3 px-1">
          <p className="flex min-w-0 flex-col">
            <span className="truncate text-small font-medium text-foreground">{title}</span>
            <span className="tnum text-small text-muted-foreground">
              {formatMoney(total)} · {formatTurnaround(packageDays)}
            </span>
          </p>
          <Button onClick={continueOrder} className="shrink-0">
            Order now
          </Button>
        </div>
      </div>

      {/* How ordering works — escrow trust copy (Section 6) */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>How ordering works</DialogTitle>
            <DialogDescription>
              Every order on this platform is protected by escrow.
            </DialogDescription>
          </DialogHeader>
          <ol className="flex flex-col gap-3 text-small text-foreground">
            {[
              "Choose measurements — saved profiles make it a 30-second step, and they're frozen into the order so nothing changes silently.",
              "Pick how the work gets done — drop-off, pick-up or delivery.",
              `Pay ${formatMoney(total)} into escrow — the tailor only gets paid after you confirm the work is done.`,
              "Track progress — milestones and photos at every stage, with a chat for questions.",
              "Confirm delivery — your money is released to the tailor once you're happy.",
            ].map((step, i) => (
              <li key={i} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/10 text-xs font-semibold text-accent"
                >
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <p className="flex items-start gap-2 rounded-md border border-success/40 bg-success/10 p-3 text-small text-foreground">
            <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            Your money is held safely until you approve. If something goes
            wrong, a dispute freezes the funds while an admin reviews it.
          </p>
          <p className="flex items-start gap-2 text-small text-muted-foreground">
            <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            Online checkout (measurements, delivery, payment) is being
            connected — for now, browse the tailor&apos;s other services or
            save this page.
          </p>
        </DialogContent>
      </Dialog>
    </>
  )
}
