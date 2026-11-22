"use client"

/**
 * "Message {tailor}" entry point (Step 11, spec 3.7 "pre-order inquiry
 * per listing"). Starts (or resumes) the signed-in customer's inquiry
 * thread about one listing, then opens it. Signed-out visitors are sent
 * to sign-in with a return path — the caller passes it in.
 */
import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { startInquiryAction } from "@/app/actions/chat"
import { Button } from "@/components/ui/button"
import type { VariantProps } from "class-variance-authority"
import { HugeiconsIcon } from "@hugeicons/react"
import { MessageSquareIcon } from "@hugeicons/core-free-icons"

type BtnVariant = VariantProps<typeof Button>["variant"]
type BtnSize = VariantProps<typeof Button>["size"]

export function InquiryButton({
  listingId,
  label,
  variant = "secondary",
  size = "lg",
  className,
}: {
  listingId: string
  label: string
  variant?: BtnVariant
  size?: BtnSize
  className?: string
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()

  function start() {
    startTransition(async () => {
      const res = await startInquiryAction(listingId)
      if (res.ok) {
        router.push(`/messages/${res.data.conversationId}`)
      } else if (res.error === "Your session expired — sign in again.") {
        router.push(`/signin?callbackUrl=${encodeURIComponent(window.location.pathname)}`)
      } else {
        toast.error(res.error)
      }
    })
  }

  return (
    <Button variant={variant} size={size} onClick={start} disabled={pending} className={className} aria-busy={pending}>
      <HugeiconsIcon icon={MessageSquareIcon} className="size-4" aria-hidden />
      {label}
    </Button>
  )
}
