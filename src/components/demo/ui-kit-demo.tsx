"use client"

import * as React from "react"
import Image from "next/image"
import {
  BellIcon,
  CheckIcon,
  InfoIcon,
  PartyPopperIcon,
  ScissorsIcon,
} from "lucide-react"
import { toast } from "sonner"

import { cn } from "@/lib/utils"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer"
import { Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { formatMoney } from "@/lib/format"

/* ------------------------------------------------------------------ */
/* Hold-to-confirm (Section 8) — overlay clipped inset(0 100% 0 0) →    */
/* inset(0) while held (linear), 200ms ease-out release, scale(0.97).   */
/* Keyboard activation confirms instantly — never animated.             */
/* ------------------------------------------------------------------ */
function HoldToConfirmButton({
  label,
  confirmLabel = "Confirmed",
  holdMs = 1600,
  onConfirm,
}: {
  label: string
  confirmLabel?: string
  holdMs?: number
  onConfirm?: () => void
}) {
  const [progress, setProgress] = React.useState(0)
  const [holding, setHolding] = React.useState(false)
  const [done, setDone] = React.useState(false)
  const raf = React.useRef<number | undefined>(undefined)
  const holdId = React.useId()

  const stop = React.useCallback(() => {
    if (raf.current) cancelAnimationFrame(raf.current)
    raf.current = undefined
    setHolding(false)
    setProgress(0)
  }, [])

  React.useEffect(() => () => stop(), [stop])

  const finish = () => {
    stop()
    setDone(true)
    onConfirm?.()
    setTimeout(() => setDone(false), 2000)
  }

  const begin = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (done) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setHolding(true)
    const t0 = performance.now()
    const step = (now: number) => {
      const p = Math.min((now - t0) / holdMs, 1)
      setProgress(p)
      if (p >= 1) {
        finish()
        return
      }
      raf.current = requestAnimationFrame(step)
    }
    raf.current = requestAnimationFrame(step)
  }

  return (
    <button
      type="button"
      className="pressable relative inline-flex h-11 select-none items-center justify-center overflow-hidden rounded-md border border-danger/30 bg-surface px-5 text-small font-semibold text-danger disabled:pointer-events-none disabled:opacity-50"
      style={{ touchAction: "none" }}
      onPointerDown={begin}
      onPointerUp={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => {
        // Keyboard users confirm with a single press — instantly, no animation
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault()
          finish()
        }
      }}
      aria-describedby={holdId}
    >
      <span id={holdId} className="sr-only">
        Press and hold for {holdMs / 1000} seconds to confirm. Keyboard users:
        press Enter once.
      </span>
      <span
        aria-hidden="true"
        /* Background only while a sweep is visible — at rest the span is
           clipped to nothing and carries no background, so contrast
           checkers resolve the label against the real surface (Step 16). */
        className={cn("absolute inset-0", (holding || progress > 0) && "bg-danger/15")}
        style={{
          clipPath: `inset(0 ${100 - progress * 100}% 0 0)`,
          transition: holding ? "none" : "clip-path 200ms var(--ease-out)",
        }}
      />
      <span
        /* Red one step darker than --danger at rest so the label clears
           4.5:1 on BOTH the white surface and the 15% tint that sweeps
           beneath it — checkers resolve that overlay as the background
           even while it is fully clipped (Step 16 a11y; dark red passes). */
        className="relative flex items-center gap-2 text-[#b91c1c] dark:text-danger"
      >
        {done ? <CheckIcon className="size-4" aria-hidden="true" /> : null}
        {done ? confirmLabel : progress > 0 ? "Keep holding…" : label}
      </span>
    </button>
  )
}

/* ------------------------------------------------------------------ */
/* Demo: buttons                                                        */
/* ------------------------------------------------------------------ */
function ButtonsDemo() {
  const [checkingOut, setCheckingOut] = React.useState(false)

  return (
    <DemoBlock title="Buttons" hint="Press feedback 160ms · hover gated · loading blur crossfade">
      <div className="flex flex-wrap items-center gap-3">
        <Button>Place order</Button>
        <Button variant="secondary">Message tailor</Button>
        <Button variant="ghost">Skip</Button>
        <Button variant="destructive">Cancel order</Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm">Small</Button>
        <Button size="md">Medium · 44px</Button>
        <Button size="lg">Large</Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          loading={checkingOut}
          onClick={() => {
            setCheckingOut(true)
            setTimeout(() => {
              setCheckingOut(false)
              toast.success("₦18,500 is now held safely in escrow.")
            }, 1800)
          }}
        >
          Pay into escrow
        </Button>
        <Button disabled>Unavailable</Button>
        <HoldToConfirmButton
          label="Hold to cancel order"
          confirmLabel="Order cancelled"
          onConfirm={() => toast("Order cancelled — your refund is on the way.")}
        />
      </div>
    </DemoBlock>
  )
}

/* ------------------------------------------------------------------ */
/* Demo: overlays                                                       */
/* ------------------------------------------------------------------ */
function OverlaysDemo() {
  const [priceFilter, setPriceFilter] = React.useState<string[]>(["Under ₦20k"])

  const togglePrice = (label: string) =>
    setPriceFilter((prev) =>
      prev.includes(label) ? prev.filter((p) => p !== label) : [...prev, label],
    )

  return (
    <DemoBlock title="Dialog · Drawer · Popover · Tooltip" hint="Dialog 200ms/150ms · drawer ease-drawer · popover origin-aware">
      <div className="flex flex-wrap items-center gap-3">
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="secondary">How escrow works</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Your money stays safe</DialogTitle>
              <DialogDescription>
                When you place an order, we hold your payment and the tailor does
                not receive it until you confirm the work is delivered and looks
                good. If something goes wrong, our team steps in and refunds are
                handled on-platform.
              </DialogDescription>
            </DialogHeader>
            <ol className="flex flex-col gap-2 text-small text-muted-foreground">
              <li>1. You pay into escrow when the tailor accepts.</li>
              <li>2. The tailor makes your garment and posts progress photos.</li>
              <li>3. You confirm delivery — then the tailor is paid.</li>
            </ol>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="ghost">Close</Button>
              </DialogClose>
              <DialogClose asChild>
                <Button>Got it</Button>
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Drawer>
          <DrawerTrigger asChild>
            <Button variant="secondary">Filters</Button>
          </DrawerTrigger>
          <DrawerContent>
            <DrawerHeader>
              <DrawerTitle>Filter results</DrawerTitle>
              <DrawerDescription>Narrow down to tailors that fit your budget.</DrawerDescription>
            </DrawerHeader>
            <div className="flex flex-col gap-1 px-4" role="group" aria-label="Price filters">
              {["Under ₦20k", "₦20k – ₦50k", "₦50k – ₦150k", "₦150k+"].map((label) => {
                const active = priceFilter.includes(label)
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => togglePrice(label)}
                    className="flex min-h-11 items-center justify-between rounded-md px-3 text-small font-medium hoverfine:bg-surface-hover"
                  >
                    <span className="tnum">{label}</span>
                    {active ? <CheckIcon className="size-4 text-accent-text" aria-hidden="true" /> : null}
                  </button>
                )
              })}
            </div>
            <DrawerFooter>
              <DrawerClose asChild>
                <Button size="lg">Show 128 results</Button>
              </DrawerClose>
            </DrawerFooter>
          </DrawerContent>
        </Drawer>

        <Popover>
          <PopoverTrigger
            className="pressable relative inline-flex size-11 items-center justify-center rounded-md border border-border bg-surface shadow-sm"
            aria-label="Notifications"
          >
            <BellIcon className="size-4" />
            <span aria-hidden="true" className="absolute top-2 right-2 size-2 rounded-full bg-danger" />
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 p-0">
            <p className="border-b border-border px-4 py-3 text-small font-semibold">Notifications</p>
            <ul className="flex flex-col">
              {[
                { icon: ScissorsIcon, text: "Amaka started cutting your ankara dress.", time: "12m ago" },
                { icon: PartyPopperIcon, text: "Quote received from Eze & Sons.", time: "1h ago" },
                { icon: InfoIcon, text: "Your measurements profile was updated.", time: "Yesterday" },
              ].map((n) => (
                <li key={n.text} className="flex items-start gap-3 border-b border-border px-4 py-3 last:border-b-0">
                  <n.icon className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden="true" />
                  <div className="flex flex-col gap-0.5">
                    <p className="text-small text-foreground">{n.text}</p>
                    <p className="text-xs text-muted-foreground">{n.time}</p>
                  </div>
                </li>
              ))}
            </ul>
          </PopoverContent>
        </Popover>

        <TooltipProvider>
          <div className="flex items-center gap-2">
            {["Verified tailors", "Escrow protected", "Free re-measure"].map((tip) => (
              <Tooltip key={tip}>
                <TooltipTrigger
                  className="pressable inline-flex size-11 items-center justify-center rounded-full bg-surface-2 text-small font-semibold text-foreground"
                >
                  ?
                </TooltipTrigger>
                <TooltipContent>{tip}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        </TooltipProvider>
      </div>
    </DemoBlock>
  )
}

/* ------------------------------------------------------------------ */
/* Demo: tabs                                                           */
/* ------------------------------------------------------------------ */
const SERVICES = [
  { name: "Bespoke Ankara midi dress", priceMinor: 1_850_000, days: 7 },
  { name: "Two-piece iro & buba set", priceMinor: 2_200_000, days: 10 },
  { name: "Evening / occasion gown", priceMinor: 6_500_000, days: 30 },
]

function TabsDemo() {
  return (
    <DemoBlock title="Tabs" hint="Clip-path colour wipe · instant for keyboard arrows">
      <Tabs defaultValue="services">
        <TabsList>
          <TabsTrigger value="services">Services</TabsTrigger>
          <TabsTrigger value="portfolio">Portfolio</TabsTrigger>
          <TabsTrigger value="reviews">Reviews</TabsTrigger>
        </TabsList>
        <TabsContent value="services" className="mt-4">
          <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
            {SERVICES.map((s) => (
              <li key={s.name} className="flex items-center justify-between gap-4 px-4 py-3.5">
                <span className="text-small font-medium text-foreground">{s.name}</span>
                <span className="tnum text-small text-muted-foreground">
                  from <span className="font-semibold text-foreground">{formatMoney(s.priceMinor)}</span> · {s.days}d
                </span>
              </li>
            ))}
          </ul>
        </TabsContent>
        <TabsContent value="portfolio" className="mt-4">
          <div className="grid grid-cols-3 gap-3">
            {["ankara-dress", "iro-buba", "evening-gown"].map((name) => (
              <div key={name} className="relative aspect-[4/3] overflow-hidden rounded-md">
                <Image
                  src={`/img/portfolio/${name}.svg`}
                  alt={`${name.replace("-", " ")} sample work`}
                  fill
                  sizes="(max-width: 640px) 33vw, 220px"
                  className="object-cover"
                />
              </div>
            ))}
          </div>
        </TabsContent>
        <TabsContent value="reviews" className="mt-4">
          <div className="flex flex-col gap-3">
            {[
              { name: "Ngozi E.", rating: 5, body: "The fit is perfect. She finished two days before the due date and the finishing is very clean." },
              { name: "Ada O.", rating: 5, body: "Communication was easy and she sent photos at every stage. Will order again." },
            ].map((r) => (
              <figure key={r.name} className="rounded-lg border border-border bg-surface p-4">
                <figcaption className="text-small font-semibold text-foreground">
                  {r.name} · {"★".repeat(r.rating)}
                </figcaption>
                <blockquote className="mt-1 text-small text-muted-foreground">{r.body}</blockquote>
              </figure>
            ))}
          </div>
        </TabsContent>
      </Tabs>
    </DemoBlock>
  )
}

/* ------------------------------------------------------------------ */
/* Demo: card + skeletons                                               */
/* ------------------------------------------------------------------ */
function CardsAndSkeletonsDemo() {
  return (
    <DemoBlock title="Card & Skeleton" hint="Hover lift on pointer devices only · shimmer respects reduced motion">
      <div className="grid gap-4 sm:grid-cols-2">
        {/* Listing card */}
        <div className="pressable hover-lift relative flex flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-sm">
          <div className="relative aspect-[4/3]">
            <Image
              src="/img/portfolio/suit.svg"
              alt="Navy two-piece suit, fully canvassed — sample work"
              fill
              sizes="(max-width: 640px) 100vw, 300px"
              className="object-cover"
            />
          </div>
          <div className="flex flex-col gap-1.5 p-4">
            <h3 className="font-display text-h3 font-semibold">Two-piece suit, fully canvassed</h3>
            <p className="text-small text-muted-foreground">Eze &amp; Sons Tailoring · Yaba</p>
            <p className="tnum text-small">
              From <span className="font-semibold">{formatMoney(8_500_000)}</span>
              <span className="text-muted-foreground"> · 21 days</span>
            </p>
          </div>
        </div>

        {/* Loading state for the same card */}
        <div className="relative flex flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-sm" aria-hidden="true">
          <Skeleton className="aspect-[4/3] h-auto rounded-none" />
          <div className="flex flex-col gap-2.5 p-4">
            <Skeleton className="h-5 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="h-4 w-2/5" />
          </div>
        </div>
      </div>
      <p className="text-small text-muted-foreground">
        Right card shows the loading skeleton for the left card — same reserved
        aspect ratio, so no layout shift while results load.
      </p>
    </DemoBlock>
  )
}

/* ------------------------------------------------------------------ */
/* Demo: form field (validation on blur) + toasts                       */
/* ------------------------------------------------------------------ */
function FormAndToastsDemo() {
  const [email, setEmail] = React.useState("")
  const [error, setError] = React.useState<string>()

  return (
    <DemoBlock title="Field & Toasts" hint="Errors via aria-describedby · validation fires on blur">
      <form
        className="flex max-w-sm flex-col gap-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          const err = validateEmail(email)
          setError(err)
          if (!err) toast.success(`We'll send order updates to ${email}`)
        }}
      >
        <Field
          label="Email address"
          hint="Order updates and receipts are sent here."
          error={error}
        >
          <Input
            type="email"
            inputMode="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onBlur={() => setError(validateEmail(email))}
          />
        </Field>
        <div className="flex flex-wrap gap-3">
          <Button type="submit">Save email</Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => toast("Quote sent to Amaka Stitches.")}
          >
            Fire a toast
          </Button>
        </div>
      </form>
    </DemoBlock>
  )
}

function validateEmail(value: string): string | undefined {
  if (!value) return "Enter your email address."
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return "That email doesn't look right — check the spelling."
  return undefined
}

/* ------------------------------------------------------------------ */
/* Layout                                                               */
/* ------------------------------------------------------------------ */
function DemoBlock({
  title,
  hint,
  children,
}: {
  title: string
  hint: string
  children: React.ReactNode
}) {
  return (
    <section className="rise flex flex-col gap-4 border-t border-border pt-8">
      <div className="flex flex-col gap-1">
        <h3 className="font-display text-h2 font-semibold text-foreground">{title}</h3>
        <p className="text-small text-muted-foreground">{hint}</p>
      </div>
      {children}
    </section>
  )
}

export function UiKitDemo() {
  return (
    <div className="flex flex-col gap-8">
      <ButtonsDemo />
      <OverlaysDemo />
      <TabsDemo />
      <CardsAndSkeletonsDemo />
      <FormAndToastsDemo />
    </div>
  )
}
