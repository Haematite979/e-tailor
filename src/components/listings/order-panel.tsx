"use client"

/**
 * Order panel for the service page (Step 6 → reworked in Step 8).
 *
 * Package + add-on selection with a live total in integer kobo, the
 * fabric source (spec 3.2 "fabric supplied by customer vs by tailor")
 * and an optional note. "Add to cart" writes the line through the cart
 * action; "Order now" adds and jumps straight to that tailor's checkout
 * (spec 6: sticky bottom bar primary action on mobile). Anonymous
 * visitors can fill the cart — they're prompted to sign in at checkout
 * (spec 3.1), replacing the D-030 interim dialog.
 *
 * The page stays static/ISR: no cookies or session are read here.
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { addToCartAction } from "@/app/actions/cart"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { formatMoney, formatTurnaround } from "@/lib/format"
import { useCartCount } from "@/lib/cart-store"
import type { FabricSource } from "@/lib/types"
import type { ServiceAddon, ServicePackage } from "@/lib/listings"
import { HugeiconsIcon } from "@hugeicons/react"
import { InformationCircleIcon, ShieldCheckIcon, Tick02Icon } from "@hugeicons/core-free-icons"

type Choice = { packageId: string | null; addonIds: string[] }

export function OrderPanel({
  listingId,
  slug,
  tailorSlug,
  tailorName,
  title,
  basePriceMinor,
  turnaroundDays,
  revisionsIncluded,
  packages,
  addons,
}: {
  listingId: string
  slug: string
  tailorSlug: string
  tailorName: string
  title: string
  basePriceMinor: number
  turnaroundDays: number
  revisionsIncluded: number
  packages: ServicePackage[]
  addons: ServiceAddon[]
}) {
  const router = useRouter()
  const setCartCount = useCartCount((s) => s.setCount)

  const [packageId, setPackageId] = React.useState<string | null>(packages[0]?.id ?? null)
  const [addonIds, setAddonIds] = React.useState<Set<string>>(new Set())
  const [fabricSource, setFabricSource] = React.useState<FabricSource>("CUSTOMER")
  const [notes, setNotes] = React.useState("")
  const [adding, setAdding] = React.useState<"cart" | "now" | null>(null)
  const [dialogOpen, setDialogOpen] = React.useState(false)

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

  async function add(goToCheckout: boolean): Promise<boolean> {
    setAdding(goToCheckout ? "now" : "cart")
    try {
      const res = await addToCartAction({
        listingId,
        packageId,
        addonIds: [...addonIds],
        qty: 1,
        fabricSource,
        notes: notes.trim(),
      })
      if (!res.ok) {
        toast.error(res.error)
        return false
      }
      setCartCount(res.count)
      if (goToCheckout) {
        router.push(`/checkout?tailor=${encodeURIComponent(tailorSlug)}`)
      } else {
        toast.success(`Added to ${tailorName}'s cart`, {
          description: title,
          action: {
            label: "View cart",
            onClick: () => router.push("/cart"),
          },
        })
      }
      return true
    } catch {
      toast.error("Network error — try again.")
      return false
    } finally {
      setAdding(null)
    }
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
                        <HugeiconsIcon icon={Tick02Icon} className="size-3" aria-hidden="true" />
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

        {/* Fabric source (spec 3.2) — informational; priced modifiers are add-ons */}
        <fieldset className="flex flex-col gap-2">
          <legend className="text-small font-medium text-foreground">Who supplies the fabric?</legend>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { value: "CUSTOMER", label: "I'll bring it" },
                { value: "TAILOR", label: `${tailorName} supplies it` },
              ] as { value: FabricSource; label: string }[]
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                aria-pressed={fabricSource === opt.value}
                onClick={() => setFabricSource(opt.value)}
                className={`pressable min-h-11 rounded-md border px-3 text-small font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  fabricSource === opt.value
                    ? "border-accent bg-accent/5 text-foreground ring-1 ring-accent/40"
                    : "border-border bg-surface text-muted-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col gap-2">
          <label htmlFor="order-notes" className="text-small font-medium text-foreground">
            Note for the tailor <span className="text-muted-foreground">(optional)</span>
          </label>
          <Textarea
            id="order-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value.slice(0, 300))}
            rows={2}
            placeholder="Deadline, style details, anything that helps…"
            aria-describedby="order-notes-hint"
          />
          <p id="order-notes-hint" className="text-small text-muted-foreground">
            {notes.length}/300
          </p>
        </div>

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

        <div className="hidden flex-col gap-2 lg:flex">
          <Button size="lg" disabled={adding !== null} onClick={() => void add(true)}>
            <HugeiconsIcon icon={ShieldCheckIcon} className="size-4" aria-hidden="true" />
            {adding === "now" ? "Adding…" : "Order now — held in escrow"}
          </Button>
          <Button variant="secondary" disabled={adding !== null} onClick={() => void add(false)}>
            {adding === "cart" ? "Adding…" : "Add to cart"}
          </Button>
          <button
            type="button"
            onClick={() => setDialogOpen(true)}
            className="flex min-h-11 items-center gap-2 self-start text-small font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <HugeiconsIcon icon={InformationCircleIcon} className="size-4" aria-hidden="true" />
            How ordering works
          </button>
        </div>

        <p className="hidden items-start gap-2 text-small text-muted-foreground lg:flex">
          <HugeiconsIcon icon={ShieldCheckIcon} className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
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
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="secondary"
              disabled={adding !== null}
              onClick={() => void add(false)}
              aria-label="Add to cart"
            >
              {adding === "cart" ? "…" : "+"}
            </Button>
            <Button disabled={adding !== null} onClick={() => void add(true)}>
              {adding === "now" ? "Adding…" : "Order now"}
            </Button>
          </div>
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
              `Send your request — pick a package, your measurements and how the work gets done. ${tailorName} reviews it and accepts.`,
              `Pay into escrow once the request is accepted — your money is held by the platform, not the tailor.`,
              "Track progress — milestones and photos at every stage, with a chat for questions.",
              "Confirm delivery — your money is released to the tailor once you're happy.",
            ].map((step, i) => (
              <li key={i} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/10 text-xs font-semibold text-accent-text"
                >
                  {i + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <p className="flex items-start gap-2 rounded-md border border-success/40 bg-success/10 p-3 text-small text-foreground">
            <HugeiconsIcon icon={ShieldCheckIcon} className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            Your money is held safely until you approve. If something goes
            wrong, a dispute freezes the funds while an admin reviews it.
          </p>
        </DialogContent>
      </Dialog>
    </>
  )
}
