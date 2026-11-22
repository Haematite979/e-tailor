"use client"

import * as React from "react"
import { useId } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { HugeiconsIcon } from "@hugeicons/react"
import { AlertCircleIcon } from "@hugeicons/core-free-icons"

/**
 * Field — the form building block from Section 9:
 * visible label, optional hint, inline error wired through
 * `aria-describedby` + `aria-invalid`. Validation timing (on blur) is owned
 * by the consumer (React Hook Form + Zod in later steps); this component
 * only renders the accessible structure.
 */
function Field({
  label,
  htmlFor,
  hint,
  error,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  label: string
  htmlFor?: string
  hint?: string
  error?: string
  children?: React.ReactNode
}) {
  const autoId = useId()
  const id = htmlFor ?? autoId
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const showHint = Boolean(hint) && !error
  const describedBy = [showHint ? hintId : null, error ? errorId : null]
    .filter(Boolean)
    .join(" ")

  return (
    <div className={cn("flex flex-col gap-2", className)} {...props}>
      <Label htmlFor={id}>{label}</Label>
      {children ? (
        React.isValidElement<{ id?: string; "aria-describedby"?: string; "aria-invalid"?: boolean }>(
          children,
        ) ? (
          React.cloneElement(children, {
            id,
            ...(describedBy ? { "aria-describedby": describedBy } : {}),
            ...(error ? { "aria-invalid": true } : {}),
          })
        ) : (
          children
        )
      ) : (
        <Input
          id={id}
          {...(describedBy ? { "aria-describedby": describedBy } : {})}
          {...(error ? { "aria-invalid": true } : {})}
        />
      )}
      {showHint ? (
        <p id={hintId} className="text-small text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p
          id={errorId}
          className="flex items-center gap-1.5 text-small font-medium text-danger"
        >
          <HugeiconsIcon icon={AlertCircleIcon} className="size-3.5 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : null}
    </div>
  )
}

export { Field }
