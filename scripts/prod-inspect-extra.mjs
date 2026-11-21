// One-off: inspect the production rows that sit above the demo-seed baseline.
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const users = await prisma.user.findMany({
    orderBy: { createdAt: 'desc' },
    take: 2,
    select: { id: true, name: true, phone: true, roles: true, createdAt: true },
  })
  console.log('newest users:', JSON.stringify(users, null, 1))

  const order = await prisma.order.findFirst({
    orderBy: { createdAt: 'desc' },
    select: {
      id: true, number: true, status: true, createdAt: true, totalMinor: true,
      customer: { select: { name: true, phone: true } },
      items: { select: { listing: { select: { title: true } } } },
    },
  })
  console.log('newest order:', JSON.stringify(order, null, 1))

  const ledger = await prisma.ledgerEntry.findMany({
    orderBy: { createdAt: 'desc' },
    take: 5,
    select: { id: true, orderId: true, account: true, memo: true, debitMinor: true, creditMinor: true, createdAt: true },
  })
  console.log('newest ledger lines:', JSON.stringify(ledger, null, 1))

  const disputes = await prisma.dispute.findMany({
    select: { id: true, status: true, createdAt: true },
  })
  console.log('disputes:', JSON.stringify(disputes))

  const convos = await prisma.conversation.findMany({
    select: { id: true, createdAt: true, order: { select: { id: true, status: true } } },
  })
  console.log('conversations:', JSON.stringify(convos))

  await prisma.$disconnect()
}

main().catch((e) => { console.error(e); process.exit(1) })
