/**
 * E-Tailoring seed data (build spec Step 3, extended in Step 5):
 * categories, sample tailors (one PENDING_REVIEW for the admin queue,
 * with REAL stored KYC files so the review UI works), listings with
 * packages/add-ons, portfolio items, a customer with a measurement
 * profile and address, and one coupon.
 *
 * Run with: bun prisma/seed.ts   (or: bun run db:seed)
 */
import { deflateSync } from "node:zlib"
import { PrismaClient } from "@prisma/client"

import { saveBuffer } from "../src/lib/storage"

const prisma = new PrismaClient()

const NGN = "NGN"

/** Prices in kobo (integer minor units) — never floats. */
const price = (naira: number) => naira * 100

// --- Minimal PNG encoder (placeholders for KYC docs) ----------------------
// Produces real PNG bytes so the admin review UI exercises the actual
// private-file route end to end.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, "ascii"), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}

function png(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 3))
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3)
    raw[row] = 0 // no filter
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y)
      raw.writeUInt8(r, row + 1 + x * 3)
      raw.writeUInt8(g, row + 2 + x * 3)
      raw.writeUInt8(b, row + 3 + x * 3)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

/** Muted-blue "national ID card" placeholder. */
function idCardPng(): Buffer {
  const W = 640
  const H = 400
  return png(W, H, (x, y) => {
    const card = x > 60 && x < W - 60 && y > 50 && y < H - 50
    if (!card) return [26, 58, 82]
    // photo box on the left
    if (x > 90 && x < 250 && y > 110 && y < 320) return [120, 134, 150]
    // header band
    if (y > 70 && y < 100) return [214, 226, 235]
    // text lines
    const lines = [150, 190, 230, 270]
    if (x > 280 && x < 560 && lines.some((ly) => y > ly && y < ly + 18)) return [90, 106, 120]
    return [240, 246, 250]
  })
}

/** Warm "selfie" placeholder with a head silhouette. */
function selfiePng(): Buffer {
  const W = 480
  const H = 480
  const cx = W / 2
  return png(W, H, (x, y) => {
    const inHead = (x - cx) ** 2 / (110 * 110) + (y - 190) ** 2 / (130 * 130) < 1
    const inBody = (x - cx) ** 2 / (190 * 190) + (y - 430) ** 2 / (120 * 120) < 1
    if (inHead) return [122, 90, 68]
    if (inBody) return [58, 74, 96]
    return [206, 186, 168]
  })
}

async function main() {
  console.log("Seeding E-Tailoring…")

  // --- Clear (children first, FK-safe) ---------------------------------
  await prisma.otpCode.deleteMany()
  await prisma.auditLog.deleteMany()
  await prisma.notification.deleteMany()
  await prisma.message.deleteMany()
  await prisma.conversation.deleteMany()
  await prisma.review.deleteMany()
  await prisma.dispute.deleteMany()
  await prisma.payment.deleteMany()
  await prisma.ledgerEntry.deleteMany()
  await prisma.payout.deleteMany()
  await prisma.milestone.deleteMany()
  await prisma.quote.deleteMany()
  await prisma.orderEvent.deleteMany()
  await prisma.orderItem.deleteMany()
  await prisma.order.deleteMany()
  await prisma.measurementProfile.deleteMany()
  await prisma.address.deleteMany()
  await prisma.listingAddon.deleteMany()
  await prisma.listingPackage.deleteMany()
  await prisma.portfolioItem.deleteMany()
  await prisma.listing.deleteMany()
  await prisma.kycSubmission.deleteMany()
  await prisma.bankAccount.deleteMany()
  await prisma.tailorProfile.deleteMany()
  await prisma.coupon.deleteMany()
  await prisma.category.deleteMany()
  await prisma.user.deleteMany()

  // --- Categories --------------------------------------------------------
  const categories = await Promise.all(
    (
      [
        {
          slug: "suits",
          name: "Suits",
          measurementFields: [
            "chest",
            "waist",
            "hip",
            "shoulder",
            "sleeve",
            "inseam",
            "neck",
          ],
        },
        {
          slug: "dresses",
          name: "Dresses",
          measurementFields: ["bust", "waist", "hips", "shoulder", "bodiceLength", "skirtLength"],
        },
        {
          slug: "traditional-wear",
          name: "Traditional wear",
          measurementFields: ["chest", "waist", "shoulder", "sleeve", "length", "neck"],
        },
        {
          slug: "uniforms",
          name: "Uniforms",
          measurementFields: ["chest", "waist", "height", "hip", "inseam"],
        },
        {
          slug: "alterations",
          name: "Alterations",
          measurementFields: ["garmentType", "currentFit", "desiredFit"],
        },
        {
          slug: "repairs",
          name: "Repairs",
          measurementFields: ["garmentType", "damageDescription"],
        },
        {
          slug: "bridal",
          name: "Bridal",
          measurementFields: [
            "bust",
            "waist",
            "hips",
            "shoulder",
            "bodiceLength",
            "skirtLength",
            "trainLength",
          ],
        },
        {
          slug: "kids",
          name: "Kids",
          measurementFields: ["age", "height", "chest", "waist"],
        },
      ] as const
    ).map((c) => prisma.category.create({ data: { ...c } })),
  )
  const cat = Object.fromEntries(categories.map((c) => [c.slug, c.id]))

  // --- Users -------------------------------------------------------------
  const [admin, amaka, chinedu, fatima, tunde, ngozi] = await Promise.all([
    prisma.user.create({
      data: {
        name: "Platform Admin",
        email: "admin@etailor.test",
        phone: "+2348000000001",
        roles: ["ADMIN"],
      },
    }),
    prisma.user.create({
      data: { name: "Amaka Okafor", email: "amaka@etailor.test", phone: "+2348000000002", roles: ["TAILOR"] },
    }),
    prisma.user.create({
      data: { name: "Chinedu Eze", email: "chinedu@etailor.test", phone: "+2348000000003", roles: ["TAILOR"] },
    }),
    prisma.user.create({
      data: { name: "Fatima Bello", email: "fatima@etailor.test", phone: "+2348000000004", roles: ["TAILOR"] },
    }),
    prisma.user.create({
      data: { name: "Tunde Adeyemi", email: "tunde@etailor.test", phone: "+2348000000005", roles: ["TAILOR"] },
    }),
    prisma.user.create({
      data: { name: "Ngozi Eze", email: "ngozi@etailor.test", phone: "+2348012345678", roles: ["CUSTOMER", "TAILOR"] },
    }),
  ])

  // --- Tailors -----------------------------------------------------------
  const [amakaProfile, chineduProfile, fatimaProfile] = await Promise.all([
    prisma.tailorProfile.create({
      data: {
        userId: amaka.id,
        slug: "amaka-stitches",
        businessName: "Amaka Stitches",
        bio: "Fashion design graduate with 9 years of experience in bespoke dresses and traditional wear. I love bold ankara and clean finishing. Send me a photo of what you want and I will make it fit like it was drawn on you.",
        status: "ACTIVE",
        // Join dates are staggered so trust badges differ across the demo
        // catalogue (Amaka: established, no "New" badge).
        createdAt: new Date("2025-03-14T10:00:00Z"),
        lat: 6.4387,
        lng: 3.521,
        address: "12 Admiralty Way, Lekki Phase 1, Lagos",
        serviceRadiusKm: 15,
        categoryIds: ["dresses", "traditional-wear", "uniforms"].map(
          (slug) => categories.find((c) => c.slug === slug)!.id,
        ),
        workingHours: {
          mon: { open: "08:30", close: "18:00" },
          tue: { open: "08:30", close: "18:00" },
          wed: { open: "08:30", close: "18:00" },
          thu: { open: "08:30", close: "18:00" },
          fri: { open: "08:30", close: "18:00" },
          sat: { open: "10:00", close: "16:00" },
          sun: null,
        },
        maxConcurrentJobs: 6,
        ratingAvg: 4.9,
        ratingCount: 47,
        onTimeRate: 0.97,
        responseMinutesAvg: 12,
        verifiedAt: new Date("2025-11-20"),
        bank: {
          create: {
            bankCode: "058",
            accountNumberLast4: "4123",
            providerRecipientCode: "r cp_amaka_demo",
          },
        },
        kyc: {
          create: {
            idDocUrl: "kyc/amaka/id-doc.pdf",
            selfieUrl: "kyc/amaka/selfie.jpg",
            status: "APPROVED",
            reviewedBy: admin.id,
            reviewedAt: new Date("2025-11-20"),
          },
        },
      },
    }),
    prisma.tailorProfile.create({
      data: {
        userId: chinedu.id,
        slug: "eze-and-sons",
        businessName: "Eze & Sons Tailoring",
        bio: "Third-generation master tailor specialising in men's suits, senator styles and agbada. Sharp lapels, hand-finished buttonholes, delivered on time. Workshop in Yaba, serving all of Lagos.",
        status: "ACTIVE",
        // Join dates are staggered so trust badges differ across the demo
        // catalogue (Eze & Sons: established, no "New" badge).
        createdAt: new Date("2024-08-02T10:00:00Z"),
        lat: 6.5095,
        lng: 3.3711,
        address: "5 Herbert Macaulay Way, Yaba, Lagos",
        serviceRadiusKm: 25,
        categoryIds: ["suits", "traditional-wear", "alterations"].map(
          (slug) => categories.find((c) => c.slug === slug)!.id,
        ),
        workingHours: {
          mon: { open: "09:00", close: "19:00" },
          tue: { open: "09:00", close: "19:00" },
          wed: { open: "09:00", close: "19:00" },
          thu: { open: "09:00", close: "19:00" },
          fri: { open: "09:00", close: "19:00" },
          sat: { open: "10:00", close: "17:00" },
          sun: null,
        },
        maxConcurrentJobs: 8,
        ratingAvg: 4.8,
        ratingCount: 63,
        onTimeRate: 0.95,
        responseMinutesAvg: 18,
        verifiedAt: new Date("2025-10-02"),
        bank: {
          create: {
            bankCode: "011",
            accountNumberLast4: "8871",
            providerRecipientCode: "r cp_chinedu_demo",
          },
        },
        kyc: {
          create: {
            idDocUrl: "kyc/chinedu/id-doc.pdf",
            selfieUrl: "kyc/chinedu/selfie.jpg",
            status: "APPROVED",
            reviewedBy: admin.id,
            reviewedAt: new Date("2025-10-02"),
          },
        },
      },
    }),
    prisma.tailorProfile.create({
      data: {
        userId: fatima.id,
        slug: "fb-bridal-studio",
        businessName: "FB Bridal Studio",
        bio: "Bridal and evening wear studio in Ikeja. Every gown is cut to your measurements with two fittings included. I use French lace, mikado silk and the best local atiku. Your big day deserves a perfect fit.",
        status: "ACTIVE",
        // Joined recently → the "New" badge has a live example.
        createdAt: new Date("2026-09-20T10:00:00Z"),
        lat: 6.6018,
        lng: 3.3515,
        address: "23 Opebi Road, Ikeja, Lagos",
        serviceRadiusKm: 30,
        categoryIds: ["bridal", "dresses"].map(
          (slug) => categories.find((c) => c.slug === slug)!.id,
        ),
        workingHours: {
          mon: { open: "09:00", close: "17:00" },
          tue: { open: "09:00", close: "17:00" },
          wed: { open: "09:00", close: "17:00" },
          thu: { open: "09:00", close: "17:00" },
          fri: { open: "09:00", close: "17:00" },
          sat: { open: "11:00", close: "15:00" },
          sun: null,
        },
        maxConcurrentJobs: 3,
        commissionBps: 1200, // 12% — premium category tier
        ratingAvg: 4.95,
        ratingCount: 28,
        onTimeRate: 0.99,
        responseMinutesAvg: 8,
        verifiedAt: new Date("2026-01-15"),
        bank: {
          create: {
            bankCode: "058",
            accountNumberLast4: "2210",
            providerRecipientCode: "r cp_fatima_demo",
          },
        },
        kyc: {
          create: {
            idDocUrl: "kyc/fatima/id-doc.pdf",
            selfieUrl: "kyc/fatima/selfie.jpg",
            status: "APPROVED",
            reviewedBy: admin.id,
            reviewedAt: new Date("2026-01-15"),
          },
        },
      },
    }),
  ])

  // PENDING_REVIEW — for the admin verification queue. KYC files are
  // written through the real storage layer so the review page exercises
  // the signed private-file route end to end. (Old files from previous
  // seed runs remain on disk as harmless orphans in dev.)
  const tundeIdDoc = await saveBuffer("kyc", idCardPng(), "image/png")
  const tundeSelfie = await saveBuffer("kyc", selfiePng(), "image/png")
  const tundeProfile = await prisma.tailorProfile.create({
    data: {
      userId: tunde.id,
      slug: "tunde-classic-cuts",
      businessName: "Tunde Classic Cuts",
      bio: "Classic cuts for the modern gentleman. Suits, kaftans and corrections. 6 years experience, workshop in Surulere.",
      status: "PENDING_REVIEW",
      lat: 6.5,
      lng: 3.35,
      address: "9 Bode Thomas Street, Surulere, Lagos",
      serviceRadiusKm: 10,
      categoryIds: ["suits", "traditional-wear", "alterations"].map(
        (slug) => categories.find((c) => c.slug === slug)!.id,
      ),
      workingHours: {
        mon: { open: "09:00", close: "18:00" },
        tue: { open: "09:00", close: "18:00" },
        wed: { open: "09:00", close: "18:00" },
        thu: { open: "09:00", close: "18:00" },
        fri: { open: "09:00", close: "18:00" },
        sat: { open: "10:00", close: "15:00" },
        sun: null,
      },
      maxConcurrentJobs: 4,
      bank: {
        create: {
          bankCode: "033",
          accountNumberLast4: "9054",
          providerRecipientCode: "", // created by the payment provider in Step 9
        },
      },
      kyc: {
        create: {
          idDocUrl: tundeIdDoc.url,
          selfieUrl: tundeSelfie.url,
          status: "PENDING",
        },
      },
    },
  })

  // --- Listings ----------------------------------------------------------
  const mkListing = (
    tailorId: string,
    categoryId: string,
    data: {
      slug: string
      title: string
      description: string
      baseNaira: number
      turnaroundDays: number
      media: string[]
      fulfilment: string[]
      packages?: { name: string; priceNaira: number; turnaroundDays: number; details: string }[]
      addons?: { name: string; priceNaira: number }[]
    },
  ) =>
    prisma.listing.create({
      data: {
        tailorId,
        categoryId,
        slug: data.slug,
        title: data.title,
        description: data.description,
        media: data.media,
        basePriceMinor: price(data.baseNaira),
        turnaroundDays: data.turnaroundDays,
        fulfilment: data.fulfilment,
        packages: {
          create:
            data.packages?.map((p) => ({
              name: p.name,
              priceMinor: price(p.priceNaira),
              turnaroundDays: p.turnaroundDays,
              details: p.details,
            })) ?? [],
        },
        addons: {
          create:
            data.addons?.map((a) => ({ name: a.name, priceMinor: price(a.priceNaira) })) ?? [],
        },
      },
    })

  const listings = await Promise.all([
    // Amaka
    mkListing(amakaProfile.id, cat["dresses"], {
      slug: "bespoke-ankara-midi-dress",
      title: "Bespoke Ankara midi dress",
      description:
        "A made-to-measure midi dress in premium ankara. Darted bodice, invisible zip, fully lined. Bring your fabric or choose from ours. One revision included, two fittings available on request.",
      baseNaira: 18500,
      turnaroundDays: 7,
      media: ["/img/portfolio/ankara-dress.svg", "/img/portfolio/iro-buba.svg", "/img/portfolio/evening-gown.svg"],
      fulfilment: ["DROPOFF", "PICKUP", "TAILOR_DELIVERY"],
      packages: [
        {
          name: "Basic",
          priceNaira: 18500,
          turnaroundDays: 7,
          details: "Made to your measurements, one revision included.",
        },
        {
          name: "Standard",
          priceNaira: 24000,
          turnaroundDays: 7,
          details: "Lined bodice, premium zip, two revisions, one fitting.",
        },
        {
          name: "Premium",
          priceNaira: 31000,
          turnaroundDays: 10,
          details: "Designer ankara, full lining, hand-finished details, two fittings.",
        },
      ],
      addons: [
        { name: "Rush fee (3 days)", priceNaira: 5000 },
        { name: "Fabric supplied by tailor (6 yards)", priceNaira: 8000 },
        { name: "Extra revision", priceNaira: 3000 },
      ],
    }),
    mkListing(amakaProfile.id, cat["traditional-wear"], {
      slug: "two-piece-iro-buba-set",
      title: "Two-piece iro & buba set",
      description:
        "Classic iro and buba in silk or atiku, cut to your measurements. Matching gele included on request. Perfect for weddings and owambe.",
      baseNaira: 22000,
      turnaroundDays: 10,
      media: ["/img/portfolio/iro-buba.svg", "/img/portfolio/ankara-dress.svg"],
      fulfilment: ["DROPOFF", "PICKUP", "TAILOR_DELIVERY"],
      addons: [
        { name: "Matching gele (stiffened)", priceNaira: 4500 },
        { name: "Rush fee (5 days)", priceNaira: 6000 },
      ],
    }),
    // Chinedu
    mkListing(chineduProfile.id, cat["suits"], {
      slug: "two-piece-suit-fully-canvassed",
      title: "Two-piece suit, fully canvassed",
      description:
        "A proper bespoke two-piece: chest canvas, working cuff buttons, hand-finished buttonholes, trousers with side adjusters. Comes with a fitting appointment before cutting. Allow one week after fabric arrival.",
      baseNaira: 85000,
      turnaroundDays: 21,
      media: ["/img/portfolio/suit.svg", "/img/portfolio/senator.svg", "/img/portfolio/alteration.svg"],
      fulfilment: ["DROPOFF", "PICKUP"],
      packages: [
        {
          name: "Basic",
          priceNaira: 85000,
          turnaroundDays: 21,
          details: "Half-canvas two-piece, one fitting, one revision.",
        },
        {
          name: "Premium",
          priceNaira: 120000,
          turnaroundDays: 28,
          details: "Full canvas, bemberg lining, two fittings, extra trousers.",
        },
      ],
      addons: [
        { name: "Waistcoat (third piece)", priceNaira: 28000 },
        { name: "Rush fee (14 days)", priceNaira: 15000 },
        { name: "Hand-picked lapel buttonhole", priceNaira: 8000 },
      ],
    }),
    mkListing(chineduProfile.id, cat["traditional-wear"], {
      slug: "senator-style-precision-cut",
      title: "Senator style, precision cut",
      description:
        "Sharp senator suit with clean seams and reinforced neck. In sinator cashmere or your own fabric. The cut that made Eze & Sons famous in Yaba.",
      baseNaira: 25000,
      turnaroundDays: 7,
      media: ["/img/portfolio/senator.svg", "/img/portfolio/suit.svg"],
      fulfilment: ["DROPOFF", "PICKUP", "TAILOR_DELIVERY"],
      addons: [
        { name: "Embroidery (neck)", priceNaira: 8000 },
        { name: "Rush fee (4 days)", priceNaira: 5000 },
      ],
    }),
    mkListing(chineduProfile.id, cat["alterations"], {
      slug: "suit-trouser-alterations",
      title: "Suit & trouser alterations",
      description:
        "Tapering, hemming, waist adjustment, sleeve shortening, lining repairs. Bring the garment to the workshop in Yaba and get it back within 3 days. Price covers one standard alteration.",
      baseNaira: 3500,
      turnaroundDays: 3,
      media: ["/img/portfolio/alteration.svg", "/img/portfolio/suit.svg"],
      fulfilment: ["DROPOFF", "PICKUP"],
      addons: [
        { name: "Each additional alteration", priceNaira: 2000 },
        { name: "Express (24h)", priceNaira: 2500 },
      ],
    }),
    // Fatima
    mkListing(fatimaProfile.id, cat["bridal"], {
      slug: "custom-wedding-gown",
      title: "Custom wedding gown",
      description:
        "Your dream gown, drawn and cut for you alone. Includes design consultation, muslin toile, two fittings, and hand-finished beadwork. French lace and mikado silk sourced from our trusted suppliers.",
      baseNaira: 150000,
      turnaroundDays: 60,
      media: ["/img/portfolio/bridal-gown.svg", "/img/portfolio/evening-gown.svg", "/img/portfolio/ankara-dress.svg"],
      fulfilment: ["DROPOFF", "PICKUP"],
      packages: [
        {
          name: "Classic",
          priceNaira: 150000,
          turnaroundDays: 60,
          details: "Simple A-line or fit-and-flare, two fittings.",
        },
        {
          name: "Couture",
          priceNaira: 280000,
          turnaroundDays: 90,
          details: "Full lace, hand beading, corsetry, three fittings, veil included.",
        },
      ],
      addons: [
        { name: "Veil (cathedral, raw edge)", priceNaira: 25000 },
        { name: "Beaded belt", priceNaira: 18000 },
        { name: "Preservation box after the wedding", priceNaira: 12000 },
      ],
    }),
    mkListing(fatimaProfile.id, cat["dresses"], {
      slug: "evening-occasion-gown",
      title: "Evening / occasion gown",
      description:
        "Red-carpet-ready evening gowns in crepe, satin or mikado. Corseted or draped, your choice. Perfect for galas, award nights and asoebi slay.",
      baseNaira: 65000,
      turnaroundDays: 30,
      media: ["/img/portfolio/evening-gown.svg", "/img/portfolio/bridal-gown.svg"],
      fulfilment: ["DROPOFF", "PICKUP"],
      addons: [
        { name: "Built-in corset", priceNaira: 15000 },
        { name: "Rush fee (14 days)", priceNaira: 20000 },
      ],
    }),
  ])

  // --- Portfolio ---------------------------------------------------------
  const portfolio: { tailorId: string; image: string; caption: string; before?: string }[] = [
    { tailorId: amakaProfile.id, image: "/img/portfolio/ankara-dress.svg", caption: "Ankara midi with pleated hem — Lekki client, 2026" },
    { tailorId: amakaProfile.id, image: "/img/portfolio/iro-buba.svg", caption: "Silk iro & buba for an owambe in Ikoyi" },
    { tailorId: amakaProfile.id, image: "/img/portfolio/evening-gown.svg", caption: "Draped satin gown, awards night" },
    { tailorId: chineduProfile.id, image: "/img/portfolio/suit.svg", caption: "Navy two-piece, fully canvassed" },
    { tailorId: chineduProfile.id, image: "/img/portfolio/senator.svg", caption: "Cashmere senator, white embroidery" },
    { tailorId: chineduProfile.id, image: "/img/portfolio/alteration.svg", caption: "Before & after: trouser taper and re-hem", before: "/img/portfolio/suit.svg" },
    { tailorId: fatimaProfile.id, image: "/img/portfolio/bridal-gown.svg", caption: "Lace-over-mikado gown, Ikeja church wedding" },
    { tailorId: fatimaProfile.id, image: "/img/portfolio/evening-gown.svg", caption: "Corseted crepe gown with beaded belt" },
    { tailorId: fatimaProfile.id, image: "/img/portfolio/ankara-dress.svg", caption: "Bespoke ankara for the bridal train" },
    // Tunde (PENDING_REVIEW) — 5 items so his application reflects the
    // wizard's minimum portfolio requirement.
    { tailorId: tundeProfile.id, image: "/img/portfolio/suit.svg", caption: "Charcoal three-piece, Surulere wedding guest" },
    { tailorId: tundeProfile.id, image: "/img/portfolio/senator.svg", caption: "Navy senator with tonal embroidery" },
    { tailorId: tundeProfile.id, image: "/img/portfolio/iro-buba.svg", caption: "Agbada set for an engagement ceremony" },
    { tailorId: tundeProfile.id, image: "/img/portfolio/alteration.svg", caption: "Suit re-canvassing — before & after", before: "/img/portfolio/suit.svg" },
    { tailorId: tundeProfile.id, image: "/img/portfolio/ankara-dress.svg", caption: "Kaftan, weekend cut" },
  ]
  await prisma.portfolioItem.createMany({
    data: portfolio.map((p) => ({
      tailorId: p.tailorId,
      image: p.image,
      caption: p.caption,
      beforeImage: p.before ?? null,
    })),
  })

  // --- Customer: measurements + address -----------------------------------
  await prisma.measurementProfile.create({
    data: {
      userId: ngozi.id,
      label: "Me",
      unit: "cm",
      data: { bust: 92, waist: 76, hips: 99, shoulder: 39, bodiceLength: 42, skirtLength: 64 },
      version: 2,
    },
  })
  await prisma.measurementProfile.create({
    data: {
      userId: ngozi.id,
      label: "Daughter (8 yrs)",
      unit: "cm",
      data: { age: 8, height: 128, chest: 64, waist: 58 },
      version: 1,
    },
  })
  await prisma.address.create({
    data: {
      userId: ngozi.id,
      line1: "Flat 4, 17 Alagbon Street",
      city: "Yaba",
      state: "Lagos",
      lat: 6.5124,
      lng: 3.3759,
      phone: "+2348012345678",
      isDefault: true,
    },
  })

  // Ngozi is also a DRAFT tailor — demonstrates the spec 3.1 dual-role
  // (customer + tailor) and the role switcher in the header.
  await prisma.tailorProfile.create({
    data: {
      userId: ngozi.id,
      slug: "ngozi-cuts",
      businessName: "Ngozi Cuts",
      bio: "Weekend alterations and school uniforms — just getting started on E-Tailor.",
      status: "DRAFT",
      lat: 6.5124,
      lng: 3.3759,
      address: "Yaba, Lagos",
      maxConcurrentJobs: 2,
    },
  })

  // --- Coupon -------------------------------------------------------------
  await prisma.coupon.create({
    data: { code: "WELCOME10", percentOff: 10, maxUses: 500, expiresAt: new Date("2026-12-31") },
  })

  console.log(
    `Seeded ${categories.length} categories, 6 users, 5 tailors (3 ACTIVE, 1 PENDING_REVIEW, 1 DRAFT dual-role), ` +
      `${listings.length} listings, ${portfolio.length} portfolio items, 1 coupon.`,
  )
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
