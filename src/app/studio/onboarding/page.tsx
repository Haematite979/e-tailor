import type { Metadata } from "next"
import Link from "next/link"
import {
  BanknoteIcon,
  BadgeCheckIcon,
  CameraIcon,
  FileCheckIcon,
  MapPinIcon,
  ScissorsIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { requireUser } from "@/lib/rbac"

export const metadata: Metadata = { title: "Become a tailor" }

/** What the Step 5 onboarding wizard will collect (spec Section 3.1). */
const WIZARD_STEPS = [
  {
    icon: ScissorsIcon,
    title: "Your shop identity",
    body: "Business name, a short bio, and the categories you sew — suits, dresses, traditional wear, alterations and more.",
  },
  {
    icon: MapPinIcon,
    title: "Location & service area",
    body: "Workshop address with a map pin and how far you deliver or pick up.",
  },
  {
    icon: CameraIcon,
    title: "Portfolio",
    body: "At least 5 photos of your best work. Before-and-after pairs are perfect for alterations.",
  },
  {
    icon: FileCheckIcon,
    title: "ID verification (KYC)",
    body: "A government ID and a selfie. Documents are stored privately; only admins reviewing your application see them.",
  },
  {
    icon: BanknoteIcon,
    title: "Payout bank account",
    body: "Where your earnings go after customers confirm delivery. The account is name-verified through our payment provider.",
  },
] as const

/**
 * Tailor onboarding preview (Step 4 shell). Any signed-in user can start
 * becoming a tailor; the wizard itself is the next build step (Section 14
 * order — no stub forms, just an honest preview of what's coming).
 */
export default async function StudioOnboardingPage() {
  const user = await requireUser("/studio/onboarding")
  const isTailor = user.roles.includes("TAILOR")

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-2 text-center">
        <h1 className="font-display text-h2">
          {isTailor ? "Your studio is waiting" : "Sell your craft on E-Tailor"}
        </h1>
        <p className="text-body text-muted-foreground">
          {isTailor
            ? "You already have the tailor role — the full onboarding wizard arrives in the next build step."
            : "Reach customers across Nigeria, get paid safely through escrow, and keep your calendar full. Here's what setting up your studio involves."}
        </p>
      </header>

      <div className="flex flex-col gap-4">
        {WIZARD_STEPS.map((step) => (
          <Card key={step.title}>
            <CardContent className="flex items-start gap-4 p-5">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-surface-2">
                <step.icon className="size-5 text-foreground" aria-hidden="true" />
              </span>
              <div className="flex flex-col gap-1">
                <h2 className="text-body font-semibold">{step.title}</h2>
                <p className="text-small text-muted-foreground">{step.body}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>How you get paid</CardTitle>
          <CardDescription>The escrow promise, both ways.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-small text-muted-foreground">
          <p className="flex items-start gap-2">
            <BadgeCheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            Customers pay into escrow before you cut a thread — no chasing
            payments.
          </p>
          <p className="flex items-start gap-2">
            <BadgeCheckIcon className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            After delivery is confirmed (or the auto-release window passes),
            your earnings minus the platform commission go to your available
            balance.
          </p>
        </CardContent>
      </Card>

      {isTailor ? (
        <Button asChild size="lg" className="self-center">
          <Link href="/studio">Go to my studio</Link>
        </Button>
      ) : (
        <div className="flex flex-col items-center gap-2">
          <Button size="lg" disabled aria-describedby="onboarding-next-step">
            Start onboarding
          </Button>
          <p id="onboarding-next-step" className="text-small text-muted-foreground">
            The wizard opens in the next build step — nothing to fill in yet.
          </p>
        </div>
      )}
    </div>
  )
}
