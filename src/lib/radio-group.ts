import type React from "react"

/**
 * Keyboard support for ARIA radio groups built from `role="radio"`
 * buttons (D-094 axe/keyboard finding). Native `<input type="radio">`
 * gets arrow-key roving for free; a custom group must implement it
 * (WAI-ARIA APG): ArrowDown/Right select the next option,
 * ArrowUp/Left the previous, wrapping at the ends. The handler moves
 * REAL focus (not aria-activedescendant) and drives the same onClick
 * the pointer would.
 */
export function onRadioGroupKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
  const forwards = e.key === "ArrowDown" || e.key === "ArrowRight"
  const backwards = e.key === "ArrowUp" || e.key === "ArrowLeft"
  if (!forwards && !backwards) return

  const group = e.currentTarget
  const radios = Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]'))
  const current = radios.findIndex((r) => r === document.activeElement)
  if (current === -1) return

  e.preventDefault()
  const dir = forwards ? 1 : -1
  const next = radios[(current + dir + radios.length) % radios.length]
  next.focus()
  next.click()
}
