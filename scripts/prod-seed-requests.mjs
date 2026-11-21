// One-off: seed the 3 demo request-board briefs into PRODUCTION Supabase (D-112 showcase).
// Mirrors prisma/seed.ts "request board" section exactly (same titles, budgets,
// date offsets, bids). Idempotent: exits without changes if any briefs exist.
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

async function main() {
  const existing = await prisma.customRequest.count()
  if (existing > 0) {
    console.log(`[prod-seed-requests] ${existing} briefs already present — skipping`)
    return
  }

  const [ngozi, bisi, kelechi, amaka, chinedu, fatima] = await Promise.all([
    prisma.user.findUnique({ where: { phone: '+2348012345678' } }),
    prisma.user.findUnique({ where: { phone: '+2348000000006' } }),
    prisma.user.findUnique({ where: { phone: '+2348000000007' } }),
    prisma.user.findUnique({ where: { phone: '+2348000000002' } }),
    prisma.user.findUnique({ where: { phone: '+2348000000003' } }),
    prisma.user.findUnique({ where: { phone: '+2348000000004' } }),
  ])
  for (const [label, u] of [['ngozi', ngozi], ['bisi', bisi], ['kelechi', kelechi], ['amaka', amaka], ['chinedu', chinedu], ['fatima', fatima]]) {
    if (!u) throw new Error(`demo user not found in production: ${label}`)
  }

  const [amakaProfile, chineduProfile, fatimaProfile] = await Promise.all([
    prisma.tailorProfile.findFirst({ where: { userId: amaka.id } }),
    prisma.tailorProfile.findFirst({ where: { userId: chinedu.id } }),
    prisma.tailorProfile.findFirst({ where: { userId: fatima.id } }),
  ])
  for (const [label, p] of [['amakaProfile', amakaProfile], ['chineduProfile', chineduProfile], ['fatimaProfile', fatimaProfile]]) {
    if (!p) throw new Error(`demo tailor profile not found in production: ${label}`)
  }

  const cats = await prisma.category.findMany({
    where: { slug: { in: ['traditional-wear', 'suits', 'alterations'] } },
  })
  const cat = Object.fromEntries(cats.map((c) => [c.slug, c.id]))
  for (const slug of ['traditional-wear', 'suits', 'alterations']) {
    if (!cat[slug]) throw new Error(`category not found in production: ${slug}`)
  }

  const day = 24 * 3600_000
  const now = Date.now()
  const briefs = [
    {
      customerId: ngozi.id,
      categoryId: cat['traditional-wear'],
      title: 'Aso-ebi set for six — emerald lace with gold accents',
      description:
        'Wedding in December on the mainland. Six women: two full-length gowns, four two-piece (blouse + wrapper). Emerald green lace with gold thread accents, matching headties included in the count. I have the lace already — pickup from me in Surulere or I can drop it at the studio. Inspiration photos attached; open to a designer\u2019s take on the neckline.',
      budgetMinor: 350_000,
      deadline: new Date(now + 45 * day),
      fabricSource: 'CUSTOMER',
      refImages: ['/img/portfolio/ankara-dress.svg', '/img/portfolio/iro-buba.svg'],
      measurements: null,
      status: 'OPEN',
      createdAt: new Date(now - 3 * day),
      expiresAt: new Date(now + 11 * day),
      bids: [
        { profile: amakaProfile, amountMinor: 342_000, days: 21, note: 'Count me in — I can start with a toile for the gowns next week. Gold accents machine-embroidered to match the lace.', status: 'PENDING', at: new Date(now - 2 * day) },
        { profile: fatimaProfile, amountMinor: 368_000, days: 18, note: 'I\u2019d source a heavier gold trim for the wrappers — slightly above budget but the finish photographs beautifully. Fittings at my Ikeja studio.', status: 'PENDING', at: new Date(now - 1 * day) },
      ],
    },
    {
      customerId: bisi.id,
      categoryId: cat['suits'],
      title: 'Three-piece navy wedding suit, slim fit',
      description:
        'Groom\u2019s suit for a March wedding — navy, slim fit, peak lapels. Fabric not bought yet, so include sourcing in your bid. I\u2019m 1.82m, broad shoulders; can share measurements after we agree. Lagos-based, flexible on fittings.',
      budgetMinor: 180_000,
      deadline: new Date(now + 60 * day),
      fabricSource: 'TAILOR',
      refImages: ['/img/portfolio/suit.svg'],
      measurements: null,
      status: 'OPEN',
      createdAt: new Date(now - 1 * day),
      expiresAt: new Date(now + 13 * day),
      bids: [
        { profile: chineduProfile, amountMinor: 175_000, days: 14, note: 'Peak lapels are my house speciality. I source the navy from Katanga — three options to pick from at the first fitting. Includes pressing and a garment bag.', status: 'PENDING', at: new Date(now - 20 * 3600_000) },
      ],
    },
    {
      customerId: kelechi.id,
      categoryId: cat['alterations'],
      title: 'Re-bead a caftan neckline (beads supplied)',
      description:
        'Vintage caftan, the neckline beads came loose after washing. I have most of the original beads. Just need the neckline re-strung and reinforced so it holds.',
      budgetMinor: 25_000,
      deadline: null,
      fabricSource: 'CUSTOMER',
      refImages: [],
      measurements: null,
      status: 'CLOSED',
      createdAt: new Date(now - 20 * day),
      expiresAt: new Date(now - 6 * day),
      bids: [],
    },
  ]

  for (const brief of briefs) {
    const created = await prisma.customRequest.create({
      data: {
        customerId: brief.customerId,
        categoryId: brief.categoryId,
        title: brief.title,
        description: brief.description,
        budgetMinor: brief.budgetMinor,
        currency: 'NGN',
        deadline: brief.deadline,
        fabricSource: brief.fabricSource,
        refImages: brief.refImages,
        measurements: brief.measurements,
        status: brief.status,
        createdAt: brief.createdAt,
        updatedAt: brief.createdAt,
        expiresAt: brief.expiresAt,
      },
    })
    for (const bid of brief.bids) {
      await prisma.bid.create({
        data: {
          requestId: created.id,
          tailorId: bid.profile.id,
          amountMinor: bid.amountMinor,
          currency: 'NGN',
          turnaroundDays: bid.days,
          note: bid.note,
          status: bid.status,
          createdAt: bid.at,
          updatedAt: bid.at,
        },
      })
    }
  }

  console.log(
    `[prod-seed-requests] ${briefs.length} briefs (${briefs.filter((b) => b.status === 'OPEN').length} open, ${briefs.reduce((s, b) => s + b.bids.length, 0)} waiting bids)`
  )
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1 })
  .finally(() => prisma.$disconnect())
