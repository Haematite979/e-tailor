"use client"

/**
 * Tailor reply form (Step 12, spec 3.8 "tailors can reply once").
 * The reply slot is one per review; posting it the first time notifies
 * the customer, editing afterwards is silent (typos in your livelihood
 * shouldn't be permanent — but no notification spam on edits).
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { replyToReviewAction } from "@/app/actions/reviews"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { HugeiconsIcon } from "@hugeicons/react"
import { LoaderCircleIcon } from "@hugeicons/core-free-icons"

export function ReplyForm({
  reviewId,
  existingReply,
}: {
  reviewId: string
  existingReply: string | null
}) {
  const router = useRouter()
  const [reply, setReply] = React.useState(existingReply ?? "")
  const [busy, setBusy] = React.useState(false)
  const isEdit = existingReply != null

  async function submit() {
    if (busy) return
    if (reply.trim().length < 2) {
      toast.error("Write a short reply — at least 2 characters.")
      return
    }
    setBusy(true)
    try {
      const res = await replyToReviewAction(reviewId, { reply: reply.trim() })
      if (res.ok) {
        toast.success(isEdit ? "Reply updated" : "Reply posted")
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
      <Field
        label={isEdit ? "Your reply (editable)" : "Reply to this review"}
        htmlFor={`reply-${reviewId}`}
        hint="Public on your storefront. Thank the customer or set the record straight — calmly."
      >
        <Textarea
          id={`reply-${reviewId}`}
          rows={2}
          value={reply}
          onChange={(e) => setReply(e.target.value.slice(0, 1000))}
          placeholder="Thank you for the honest feedback — …"
        />
      </Field>
      <Button type="submit" size="sm" disabled={busy} aria-busy={busy} className="self-start">
        {busy ? <HugeiconsIcon icon={LoaderCircleIcon} className="size-4 animate-spin" aria-hidden="true" /> : null}
        {isEdit ? "Update reply" : "Post reply"}
      </Button>
    </form>
  )
}
