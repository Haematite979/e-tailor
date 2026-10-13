/**
 * Order status presentation (Step 8). Keeps the status vocabulary in
 * one place: badge text for customers, plus a tone per status that
 * maps onto the design tokens (never colour alone — the text always
 * carries the state, spec Section 11).
 */
import type { OrderStatus } from "@prisma/client"

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  REQUESTED: "Requested",
  QUOTED: "Quoted",
  ACCEPTED: "Accepted",
  PAID_ESCROW: "Paid — in escrow",
  IN_PROGRESS: "In progress",
  READY_FOR_FITTING: "Ready for fitting",
  ADJUSTMENTS: "Adjustments",
  READY_FOR_DELIVERY: "Ready for delivery",
  DELIVERED: "Delivered",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  DISPUTED: "Disputed",
  REFUNDED: "Refunded",
}

/** Tailwind classes per status family (info / success / warning / danger / neutral). */
export const ORDER_STATUS_STYLES: Record<OrderStatus, string> = {
  REQUESTED: "bg-info/10 text-info",
  QUOTED: "bg-info/10 text-info",
  ACCEPTED: "bg-info/10 text-info",
  PAID_ESCROW: "bg-success/10 text-success",
  IN_PROGRESS: "bg-info/10 text-info",
  READY_FOR_FITTING: "bg-warning/10 text-warning",
  ADJUSTMENTS: "bg-warning/10 text-warning",
  READY_FOR_DELIVERY: "bg-info/10 text-info",
  DELIVERED: "bg-success/10 text-success",
  COMPLETED: "bg-success/10 text-success",
  CANCELLED: "bg-surface-2 text-muted-foreground",
  DISPUTED: "bg-danger/10 text-danger",
  REFUNDED: "bg-surface-2 text-muted-foreground",
}

export function orderStatusBadge(status: OrderStatus): string {
  return ORDER_STATUS_LABELS[status] ?? status
}
