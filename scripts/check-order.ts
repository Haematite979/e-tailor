/**
 * Step 8 spot-check: verify the placed order's DB shape end to end —
 * snapshot frozen, addons snapshot persisted, event log written, cart
 * cookie untouched for the OTHER tailor (that one is cookie-side; this
 * script checks the DB half).
 */
import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

async function main() {
  const order = await prisma.order.findFirst({
    where: { number: "ET-MV6UMJJ4" },
    include: { items: true, events: true, tailor: true, deliveryAddress: true },
  })
  if (!order) throw new Error("order not found")

  console.log("order:", {
    number: order.number,
    status: order.status,
    customerId: order.customerId,
    tailor: order.tailor.businessName,
    fulfilment: order.fulfilment,
    subtotalMinor: order.subtotalMinor,
    totalMinor: order.totalMinor,
    currency: order.currency,
    deliveryAddress: order.deliveryAddress?.line1 ?? null,
    measurementSnapshot: order.measurementSnapshot,
  })
  console.log("items:", order.items.map((i) => ({
    listing: i.listingId,
    packageId: i.packageId,
    qty: i.quantity,
    priceMinor: i.priceMinor,
    fabricSource: i.fabricSource,
    notes: i.notes,
    addonsSnapshot: i.addonsSnapshot,
    refImages: i.refImages,
  })))
  console.log("events:", order.events.map((e) => ({ status: e.status, note: e.note })))

  // Also confirm no ledger/payment rows exist yet (Step 9 owns those).
  const payments = await prisma.payment.count({ where: { orderId: order.id } })
  const ledger = await prisma.ledgerEntry.count({ where: { orderId: order.id } })
  console.log("payments:", payments, "ledger entries:", ledger, "(expected 0/0 — Step 9)")

  const audit = await prisma.auditLog.findMany({
    where: { action: "order.create" },
    orderBy: { createdAt: "desc" },
    take: 1,
    select: { action: true, target: true, meta: true },
  })
  console.log("audit:", audit)
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
