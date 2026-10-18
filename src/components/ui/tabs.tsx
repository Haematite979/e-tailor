"use client"

import * as React from "react"
import * as TabsPrimitive from "@radix-ui/react-tabs"

import { cn } from "@/lib/utils"

/**
 * Tabs — Section 8 spec: seamless color transition via a duplicate,
 * active-styled tab list revealed with an animated `clip-path` that is
 * repositioned over the real (active) trigger.
 *
 * Accessibility / motion rules:
 * - The duplicate layer is `aria-hidden` and `pointer-events-none`; the real
 *   Radix triggers carry all semantics and keyboard behaviour.
 * - Keyboard-driven changes set `data-keyboard` on the list, which disables
 *   the clip transition — keyboard actions never animate (Section 7.2).
 * - Clip position is written to the overlay element inside a layout effect
 *   (no hydration mismatch, no first-paint wipe).
 */

const Tabs = TabsPrimitive.Root

const TRIGGER_CLASSES = [
  "relative z-10 inline-flex h-11 items-center justify-center gap-1.5 rounded-full",
  "px-4 text-small font-medium whitespace-nowrap outline-none select-none",
  /* Solid foreground — passes 4.5:1 on the list surface AND on the green
     active pill that sits in the clip layer behind triggers, so contrast
     holds however a checker resolves the stack (Step 16 a11y). */
  "text-foreground",
  "data-[state=active]:text-transparent",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
].join(" ")

const COPY_CLASSES = [
  "inline-flex h-11 items-center justify-center gap-1.5 rounded-full",
  "px-4 text-small font-medium whitespace-nowrap select-none",
  "bg-primary text-primary-foreground",
].join(" ")

function TabsList({
  className,
  children,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.List>) {
  const listRef = React.useRef<HTMLDivElement>(null)
  const clipRef = React.useRef<HTMLDivElement>(null)

  const updateClip = React.useCallback(() => {
    const list = listRef.current
    const clip = clipRef.current
    if (!list || !clip) return
    const active = list.querySelector<HTMLElement>('[role="tab"][data-state="active"]')
    if (!active) {
      clip.style.setProperty("--tab-left", "0px")
      clip.style.setProperty("--tab-right", "0px")
      return
    }
    clip.style.setProperty("--tab-left", `${active.offsetLeft}px`)
    clip.style.setProperty("--tab-right", `${active.offsetLeft + active.offsetWidth}px`)
  }, [])

  React.useLayoutEffect(() => {
    updateClip()

    const list = listRef.current
    if (!list) return

    const ro = new ResizeObserver(updateClip)
    ro.observe(list)
    list.querySelectorAll('[role="tab"]').forEach((tab) => ro.observe(tab))

    const mo = new MutationObserver(updateClip)
    mo.observe(list, { attributes: true, attributeFilter: ["data-state"], subtree: true })

    document.fonts?.ready.then(updateClip).catch(() => {})

    return () => {
      ro.disconnect()
      mo.disconnect()
    }
  }, [updateClip])

  const labels = React.Children.toArray(children).filter(React.isValidElement)

  return (
    <TabsPrimitive.List
      ref={listRef}
      data-keyboard={undefined}
      className={cn("ui-tabs-list rounded-full bg-surface-2 p-1", className)}
      onPointerDown={() => listRef.current?.removeAttribute("data-keyboard")}
      onKeyDown={() => listRef.current?.setAttribute("data-keyboard", "true")}
      {...props}
    >
      {children}
      {/* Duplicate active-styled layer, revealed through the animated clip */}
      <div ref={clipRef} className="ui-tabs-clip z-0" aria-hidden="true">
        {labels.map((child) => {
          const { value, children: label } = child.props as {
            value: string
            children?: React.ReactNode
          }
          return (
            <span key={value} className={COPY_CLASSES}>
              {label}
            </span>
          )
        })}
      </div>
    </TabsPrimitive.List>
  )
}

function TabsTrigger({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      data-slot="tabs-trigger"
      className={cn(TRIGGER_CLASSES, className)}
      {...props}
    />
  )
}

function TabsContent({
  className,
  ...props
}: React.ComponentProps<typeof TabsPrimitive.Content>) {
  return (
    <TabsPrimitive.Content
      data-slot="tabs-content"
      className={cn("outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent", className)}
      {...props}
    />
  )
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
