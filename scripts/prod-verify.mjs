// One-off: verify production Supabase after db push of CustomRequest/Bid (D-112).
// Uses the Prisma client generated from schema.postgres.prisma.
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()
const q = (s) => prisma.$queryRawUnsafe(s)
const names = (rows, key) => rows.map((r) => r[key]).join(', ')

async function main() {
  const tables = await q(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_name IN ('CustomRequest','Bid','OrderItem','LedgerEntry')
     ORDER BY table_name`
  )
  console.log('tables present:', names(tables, 'table_name'))

  const enums = await q(
    `SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname = 'public' AND t.typtype = 'e'
       AND t.typname IN ('RequestStatus','RequestFabricSource','BidStatus')
     ORDER BY t.typname`
  )
  console.log('enums present:', names(enums, 'typname'))

  const cols = await q(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'CustomRequest'
     ORDER BY ordinal_position`
  )
  console.log('CustomRequest columns:', names(cols, 'column_name'))

  const bidCols = await q(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'Bid'
     ORDER BY ordinal_position`
  )
  console.log('Bid columns:', names(bidCols, 'column_name'))

  const awardIdx = await q(
    `SELECT indexname FROM pg_indexes
     WHERE schemaname = 'public' AND tablename = 'CustomRequest' AND indexdef LIKE '%awardedBidId%'`
  )
  console.log('awardedBidId unique index:', awardIdx.length === 1 ? 'yes' : 'MISSING')

  const [users, listings, orders, ledger, requests, bids, disputes, convos] = await Promise.all([
    prisma.user.count(),
    prisma.listing.count(),
    prisma.order.count(),
    prisma.ledgerEntry.count(),
    prisma.customRequest.count(),
    prisma.bid.count(),
    prisma.dispute.count(),
    prisma.conversation.count(),
  ])
  console.log({ users, listings, orders, ledger, requests, bids, disputes, convos })

  const expected = { users: 10, listings: 7, orders: 25, ledger: 142, requests: 3, bids: 3 }
  const ok =
    users === expected.users &&
    listings === expected.listings &&
    orders === expected.orders &&
    ledger === expected.ledger &&
    requests === expected.requests &&
    bids === expected.bids
  const openBriefs = await prisma.customRequest.findMany({
    where: { status: 'OPEN' },
    select: { title: true, _count: { select: { bids: true } } },
  })
  console.log('open briefs:', openBriefs.map((b) => `${b.title} (${b._count.bids} bids)`).join(' | '))
  console.log(ok ? 'FINAL STATE CORRECT — BOARD LIVE' : 'CHECK FAILED')
  process.exit(ok ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
