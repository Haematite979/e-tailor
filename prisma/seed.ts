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
import { PrismaClient, type OrderStatus } from "@prisma/client"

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
  await prisma.platformSetting.deleteMany()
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
  // Request board (D-112) — bids before the awarded-bid FK, requests
  // before users/categories/tailors.
  await prisma.bid.deleteMany()
  await prisma.customRequest.deleteMany()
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
  const [admin, amaka, chinedu, fatima, tunde, ngozi, bisi, kelechi, halima] = await Promise.all([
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
    // Review authors for the seeded order history (Step 12) — plain
    // customers so storefront reviews show varied, real names.
    prisma.user.create({
      data: { name: "Bisi Adeyinka", email: "bisi@etailor.test", phone: "+2348000000006", roles: ["CUSTOMER"] },
    }),
    prisma.user.create({
      data: { name: "Kelechi Nwosu", email: "kelechi@etailor.test", phone: "+2348000000007", roles: ["CUSTOMER"] },
    }),
    prisma.user.create({
      data: { name: "Halima Sani", email: "halima@etailor.test", phone: "+2348000000008", roles: ["CUSTOMER"] },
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
        // Trust metrics (rating/completion/on-time/response) are NOT set
        // here anymore — they are recomputed from the seeded order history
        // + reviews at the end of the seed (Step 12), exactly like production.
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

  // --- Order history + reviews (Step 12) ----------------------------------
  // Real COMPLETED orders (payments + balanced ledger journals + full event
  // chains + reviews) so every trust metric — rating, completion, on-time,
  // response time — is derived by the SAME performance engine production
  // uses, from data that went through the same shapes. One declined
  // request and one pre-work refund round out the completion denominators.
  const historyListings = await prisma.listing.findMany({
    where: {
      slug: {
        in: [
          "bespoke-ankara-midi-dress",
          "two-piece-iro-buba-set",
          "two-piece-suit-fully-canvassed",
          "senator-style-precision-cut",
          "suit-trouser-alterations",
          "custom-wedding-gown",
          "evening-occasion-gown",
        ],
      },
    },
    select: { id: true, slug: true, basePriceMinor: true, tailorId: true },
  })
  const listingBySlug = new Map(historyListings.map((l) => [l.slug, l]))

  type HistOrder = {
    tailor: "amaka" | "chinedu" | "fatima"
    customer: { id: string; name: string | null }
    listing: string
    priceNaira: number
    deliveryFeeNaira: number
    fulfilment: string
    turnaroundDays: number
    responseMin: number
    onTime: boolean
    daysAgo: number
    fate?: "declined" | "refunded"
    rating?: number
    subs?: [number, number, number, number]
    body?: string
    reply?: string
  }

  const TAILOR_USERS = { amaka, chinedu, fatima } as const
  const TAILOR_PROFILES = { amaka: amakaProfile, chinedu: chineduProfile, fatima: fatimaProfile } as const

  const HISTORY: HistOrder[] = [
    // ── Amaka — 10 completed + reviewed → TOP_RATED (≥10 reviews, ≥4.5)
    { tailor: "amaka", customer: bisi, listing: "bespoke-ankara-midi-dress", priceNaira: 38000, deliveryFeeNaira: 0, fulfilment: "PICKUP", turnaroundDays: 10, responseMin: 8, onTime: true, daysAgo: 72, rating: 5, subs: [5, 5, 5, 5], body: "The fit is PERFECT. I sent one photo and Amaka nailed every measurement. The pleats sit exactly where they should and the finishing is cleaner than anything I've bought off a rack." },
    { tailor: "amaka", customer: kelechi, listing: "two-piece-iro-buba-set", priceNaira: 52000, deliveryFeeNaira: 2500, fulfilment: "TAILOR_DELIVERY", turnaroundDays: 14, responseMin: 15, onTime: true, daysAgo: 64, rating: 5, subs: [5, 5, 4, 5], body: "Wore it for my sister's engagement and everybody asked for her number. Silk drapes beautifully. Delivery to Yaba was on the exact day promised.", reply: "Thank you Kelechi! The silk was a joy to work with — enjoy the owambe season." },
    { tailor: "amaka", customer: halima, listing: "bespoke-ankara-midi-dress", priceNaira: 36000, deliveryFeeNaira: 0, fulfilment: "DROPOFF", turnaroundDays: 12, responseMin: 22, onTime: true, daysAgo: 55, rating: 5, subs: [5, 5, 5, 4], body: "Second dress from Amaka and the consistency is what gets me. Same measurements, same perfect result. Communication is quick and honest about timing." },
    { tailor: "amaka", customer: ngozi, listing: "two-piece-iro-buba-set", priceNaira: 55000, deliveryFeeNaira: 3000, fulfilment: "TAILOR_DELIVERY", turnaroundDays: 14, responseMin: 40, onTime: false, daysAgo: 47, rating: 4, subs: [5, 5, 4, 3], body: "Beautiful work as always, but this one came two days after the agreed date. She told me beforehand and the delivery fee was waived, so no hard feelings — just plan ahead if you have a hard deadline." },
    { tailor: "amaka", customer: bisi, listing: "bespoke-ankara-midi-dress", priceNaira: 40000, deliveryFeeNaira: 0, fulfilment: "PICKUP", turnaroundDays: 10, responseMin: 12, onTime: true, daysAgo: 39, rating: 5, subs: [5, 4, 5, 5], body: "Bright ankara for a Friday office thing. Collected from the Lekki studio — the space is professional and she had it wrapped and ready. Inside seams are French-finished." },
    { tailor: "amaka", customer: halima, listing: "two-piece-iro-buba-set", priceNaira: 48000, deliveryFeeNaira: 2000, fulfilment: "TAILOR_DELIVERY", turnaroundDays: 16, responseMin: 30, onTime: true, daysAgo: 31, rating: 5, subs: [4, 5, 5, 5], body: "Agbada-style iro and buba for my aunt's 60th. Amaka suggested a stiffer fabric for the structure and she was right. Photos on request — it photographed beautifully." },
    { tailor: "amaka", customer: kelechi, listing: "bespoke-ankara-midi-dress", priceNaira: 37000, deliveryFeeNaira: 0, fulfilment: "DROPOFF", turnaroundDays: 11, responseMin: 18, onTime: true, daysAgo: 24, rating: 4, subs: [4, 5, 5, 4], body: "Great dress, minor grumble: the zip could be a heavier gauge for the price. Everything else — cutting, lining, delivery of updates — was top notch." },
    { tailor: "amaka", customer: ngozi, listing: "two-piece-iro-buba-set", priceNaira: 50000, deliveryFeeNaira: 0, fulfilment: "PICKUP", turnaroundDays: 13, responseMin: 25, onTime: true, daysAgo: 17, rating: 5, subs: [5, 5, 5, 5], body: "Milestone photos before delivery gave me so much peace of mind. This is what ordering custom should feel like." },
    { tailor: "amaka", customer: bisi, listing: "bespoke-ankara-midi-dress", priceNaira: 42000, deliveryFeeNaira: 2500, fulfilment: "TAILOR_DELIVERY", turnaroundDays: 10, responseMin: 11, onTime: true, daysAgo: 11, rating: 5, subs: [5, 5, 4, 5], body: "Rushed order for a wedding guest look. She confirmed the date before accepting and delivered a day early. Escrow made paying a stranger online feel safe." },
    { tailor: "amaka", customer: halima, listing: "two-piece-iro-buba-set", priceNaira: 46000, deliveryFeeNaira: 0, fulfilment: "PICKUP", turnaroundDays: 15, responseMin: 35, onTime: true, daysAgo: 6, rating: 5, subs: [5, 5, 5, 5], body: "Third order, three perfect garments. The measurement profile saves so much back and forth. Lekki studio pickup is easy to find." },

    // ── Chinedu — 5 completed + reviewed, 1 declined
    { tailor: "chinedu", customer: kelechi, listing: "two-piece-suit-fully-canvassed", priceNaira: 145000, deliveryFeeNaira: 0, fulfilment: "DROPOFF", turnaroundDays: 28, responseMin: 45, onTime: true, daysAgo: 68, rating: 5, subs: [5, 5, 4, 5], body: "Fully canvassed navy two-piece that holds its shape through a full workday. Chinedu talked me through fabric weights on chat before I paid a kobo. Worth every naira." },
    { tailor: "chinedu", customer: bisi, listing: "senator-style-precision-cut", priceNaira: 55000, deliveryFeeNaira: 2000, fulfilment: "TAILOR_DELIVERY", turnaroundDays: 12, responseMin: 20, onTime: true, daysAgo: 52, rating: 5, subs: [5, 5, 5, 5], body: "Senator with tonal embroidery for my dad's birthday. He has never had clothes that fit like this. Chinedu even called to confirm cuff details.", reply: "Thank you! Your dad's measurements are saved — next order is faster." },
    { tailor: "chinedu", customer: ngozi, listing: "suit-trouser-alterations", priceNaira: 12000, deliveryFeeNaira: 0, fulfilment: "DROPOFF", turnaroundDays: 5, responseMin: 60, onTime: true, daysAgo: 41, rating: 4, subs: [4, 5, 4, 4], body: "Tapered two pairs of trousers and re-hemmed them. Good work, honest price. Took one day longer than quoted but he messaged to say so, which I appreciate." },
    { tailor: "chinedu", customer: halima, listing: "senator-style-precision-cut", priceNaira: 60000, deliveryFeeNaira: 0, fulfilment: "PICKUP", turnaroundDays: 14, responseMin: 15, onTime: true, daysAgo: 22, rating: 5, subs: [5, 4, 5, 5], body: "Cashmere senator for my husband. The cutting is surgical — clean shoulder line, no pulling at the buttons. Surulere workshop pickup was smooth." },
    { tailor: "chinedu", customer: kelechi, listing: "two-piece-suit-fully-canvassed", priceNaira: 150000, deliveryFeeNaira: 0, fulfilment: "DROPOFF", turnaroundDays: 30, responseMin: 90, onTime: true, daysAgo: 9, rating: 4, subs: [5, 5, 3, 4], body: "The suit itself is excellent — canvassed, balanced, beautifully pressed. Response at the start was slower than I expected (a day+), so drop one star for communication, not craft." },
    { tailor: "chinedu", customer: bisi, listing: "senator-style-precision-cut", priceNaira: 58000, deliveryFeeNaira: 0, fulfilment: "DROPOFF", turnaroundDays: 12, responseMin: 30, onTime: true, daysAgo: 27, fate: "declined" },

    // ── Fatima — 5 completed + reviewed, 1 refunded before work
    { tailor: "fatima", customer: halima, listing: "custom-wedding-gown", priceNaira: 280000, deliveryFeeNaira: 0, fulfilment: "DROPOFF", turnaroundDays: 45, responseMin: 10, onTime: true, daysAgo: 95, rating: 5, subs: [5, 5, 5, 5], body: "FB Bridal made my church wedding gown and I cried when I first tried it on. Two fittings included, French lace over mikado, and the corset held all day without pinching. Guests kept asking if it was shipped in.", reply: "Halima, you were a dream bride. Congratulations again to you and yours!" },
    { tailor: "fatima", customer: ngozi, listing: "evening-occasion-gown", priceNaira: 68000, deliveryFeeNaira: 3000, fulfilment: "TAILOR_DELIVERY", turnaroundDays: 21, responseMin: 25, onTime: true, daysAgo: 70, rating: 5, subs: [5, 5, 4, 5], body: "Corseted crepe gown for an award night. The built-in corset means no visible shapewear lines. Delivered to my door, pressed and in a garment bag." },
    { tailor: "fatima", customer: bisi, listing: "evening-occasion-gown", priceNaira: 65000, deliveryFeeNaira: 0, fulfilment: "PICKUP", turnaroundDays: 24, responseMin: 120, onTime: false, daysAgo: 58, rating: 4, subs: [5, 5, 3, 4], body: "Gorgeous gown, worth the money — but the first reply took two days and delivery slipped a week in harmattan season (her excuse, and fabrics do misbehave). She kept me informed once work started." },
    { tailor: "fatima", customer: kelechi, listing: "custom-wedding-gown", priceNaira: 250000, deliveryFeeNaira: 0, fulfilment: "DROPOFF", turnaroundDays: 40, responseMin: 8, onTime: true, daysAgo: 33, rating: 5, subs: [5, 5, 5, 5], body: "My sister's gown plus a beaded belt add-on. The fitting rounds were calm and unhurried — never felt rushed into approving. Preserved in the box exactly as ordered." },
    { tailor: "fatima", customer: halima, listing: "evening-occasion-gown", priceNaira: 70000, deliveryFeeNaira: 2000, fulfilment: "TAILOR_DELIVERY", turnaroundDays: 22, responseMin: 15, onTime: true, daysAgo: 12, rating: 5, subs: [4, 5, 5, 5], body: "Asoebi-quality gown in three weeks. Rush fee add-on was worth it — best-dressed at the gala, and the beaded belt tied the whole look." },
    { tailor: "fatima", customer: kelechi, listing: "evening-occasion-gown", priceNaira: 62000, deliveryFeeNaira: 0, fulfilment: "PICKUP", turnaroundDays: 24, responseMin: 12, onTime: true, daysAgo: 45, fate: "refunded" },
  ]

  const MIN = 60_000
  const HOUR = 60 * MIN
  const DAY = 24 * HOUR

  let orderSeq = 100_000
  let completedSeeded = 0
  let reviewsSeeded = 0
  let firstReview: { id: string; orderNumber: string } | null = null
  let journalsSeeded = 0

  for (const h of HISTORY) {
    const listing = listingBySlug.get(h.listing)
    if (!listing) throw new Error(`seed history: unknown listing ${h.listing}`)

    const profile = TAILOR_PROFILES[h.tailor]
    const tailorUser = TAILOR_USERS[h.tailor]
    const feeBps = profile.commissionBps ?? 1000 // platform default 10%

    const placedAt = new Date(Date.now() - h.daysAgo * DAY - 3 * HOUR)
    const respondedAt = new Date(placedAt.getTime() + h.responseMin * MIN)
    const paidAt = new Date(respondedAt.getTime() + 45 * MIN)
    const dueDate = new Date(placedAt.getTime() + h.turnaroundDays * DAY)
    const deliveredAt = new Date(dueDate.getTime() + (h.onTime ? -6 * HOUR : 26 * HOUR))
    const completedAt = new Date(deliveredAt.getTime() + 3 * HOUR)

    const subtotalMinor = price(h.priceNaira)
    const deliveryFeeMinor = price(h.deliveryFeeNaira)
    const totalMinor = subtotalMinor + deliveryFeeMinor
    const feeMinor = Math.round((subtotalMinor * feeBps) / 10_000)

    const number = `ET-${(orderSeq++).toString(36).toUpperCase().padStart(6, "0")}`

    const status =
      h.fate === "declined" ? "CANCELLED" : h.fate === "refunded" ? "REFUNDED" : "COMPLETED"

    const order = await prisma.order.create({
      data: {
        number,
        customerId: h.customer.id,
        tailorId: profile.id,
        status,
        subtotalMinor,
        deliveryFeeMinor,
        platformFeeMinor: status === "COMPLETED" ? feeMinor : 0,
        totalMinor,
        currency: NGN,
        dueDate: h.fate === "declined" ? null : dueDate,
        fulfilment: h.fulfilment,
        createdAt: placedAt,
        items: {
          create: {
            listingId: listing.id,
            quantity: 1,
            priceMinor: subtotalMinor,
            refImages: [],
          },
        },
      },
    })

    // Full event chain — the performance engine reads these (response
    // time = first tailor-actor event; on-time = DELIVERED vs dueDate).
    const events: { orderId: string; status: OrderStatus; actorId: string | null; note: string; createdAt: Date }[] = [
      { orderId: order.id, status: "REQUESTED", actorId: h.customer.id, note: "Order placed", createdAt: placedAt },
      h.fate === "declined"
        ? { orderId: order.id, status: "CANCELLED", actorId: tailorUser.id, note: "Tailor declined — fully booked that week, nothing was charged", createdAt: respondedAt }
        : { orderId: order.id, status: "ACCEPTED", actorId: tailorUser.id, note: `Order accepted — due ${dueDate.toLocaleDateString("en-NG", { dateStyle: "medium" })}. The customer pays into escrow next.`, createdAt: respondedAt },
    ]
    if (h.fate !== "declined") {
      events.push(
        { orderId: order.id, status: "PAID_ESCROW", actorId: null, note: "Escrow deposit received (Paystack)", createdAt: paidAt },
      )
      if (h.fate === "refunded") {
        events.push({
          orderId: order.id,
          status: "REFUNDED",
          actorId: null,
          note: "Full refund — cancelled by the customer before work started",
          createdAt: new Date(paidAt.getTime() + 2 * DAY),
        })
      } else {
        events.push(
          { orderId: order.id, status: "IN_PROGRESS", actorId: tailorUser.id, note: "Work started", createdAt: new Date(paidAt.getTime() + 1 * DAY) },
          { orderId: order.id, status: "READY_FOR_DELIVERY", actorId: tailorUser.id, note: "Work finished — ready for hand-over", createdAt: new Date(deliveredAt.getTime() - 1 * DAY) },
          { orderId: order.id, status: "DELIVERED", actorId: tailorUser.id, note: h.fulfilment === "TAILOR_DELIVERY" ? "Delivered to the customer (confirmation code verified)" : "Handed over at the studio", createdAt: deliveredAt },
          { orderId: order.id, status: "COMPLETED", actorId: h.customer.id, note: "Delivery confirmed by the customer — escrow released to the tailor", createdAt: completedAt },
        )
      }
    }
    await prisma.orderEvent.createMany({ data: events })

    // Paid orders: payment row + balanced journals (deposit always;
    // release on completion, refund on refund) — production shapes.
    if (h.fate !== "declined") {
      await prisma.payment.create({
        data: {
          orderId: order.id,
          provider: "paystack",
          providerRef: `seed-${number.toLowerCase()}`,
          amountMinor: totalMinor,
          kind: "ESCROW_DEPOSIT",
          status: "SUCCESS",
          createdAt: paidAt,
        },
      })
      // Journals carry the order's own timestamps (Step 13) so the
      // earnings chart and monthly statements show real months, not a
      // "now" blob. Deposit at payment, release at completion, refund at
      // its event — the production shapes.
      const refundAt = new Date(paidAt.getTime() + 2 * DAY)
      const ledgerLines = [
        { account: "CASH", debitMinor: totalMinor, creditMinor: 0, memo: `provider settlement — ${number}`, orderId: order.id, createdAt: paidAt },
        { account: "ESCROW", debitMinor: 0, creditMinor: totalMinor, memo: `escrow held — ${number}`, orderId: order.id, createdAt: paidAt },
      ]
      if (h.fate === "refunded") {
        ledgerLines.push(
          { account: "ESCROW", debitMinor: totalMinor, creditMinor: 0, memo: `escrow refunded — ${number} (cancelled before work started)`, orderId: order.id, createdAt: refundAt },
          { account: "CASH", debitMinor: 0, creditMinor: totalMinor, memo: `refund paid out — ${number}`, orderId: order.id, createdAt: refundAt },
        )
      } else {
        ledgerLines.push(
          { account: "ESCROW", debitMinor: totalMinor, creditMinor: 0, memo: `escrow released — ${number}`, orderId: order.id, createdAt: completedAt },
          { account: "PLATFORM_FEE", debitMinor: 0, creditMinor: feeMinor, memo: `platform commission — ${number}`, orderId: order.id, createdAt: completedAt },
          { account: "TAILOR_AVAILABLE", debitMinor: 0, creditMinor: totalMinor - feeMinor, memo: `owed to tailor — ${number}`, orderId: order.id, createdAt: completedAt },
        )
      }
      await prisma.ledgerEntry.createMany({ data: ledgerLines })
      journalsSeeded += ledgerLines.length
    }

    if (status === "COMPLETED") {
      completedSeeded++
      if (h.rating && h.subs && h.body) {
        const review = await prisma.review.create({
          data: {
            orderId: order.id,
            rating: h.rating,
            fit: h.subs[0],
            quality: h.subs[1],
            communication: h.subs[2],
            timeliness: h.subs[3],
            body: h.body,
            photos: [],
            tailorReply: h.reply ?? null,
            createdAt: new Date(completedAt.getTime() + 5 * HOUR),
          },
        })
        reviewsSeeded++
        if (!firstReview) firstReview = { id: review.id, orderNumber: number }
      }
    }
  }

  // --- Coupons (Step 15, D-080/D-086) -------------------------------------
  // One live percent code (WELCOME10), one expired, one exhausted
  // (maxUses 0 — exhausted by definition, no order needed). The exhausted
  // trick keeps every verified order number untouched.
  await prisma.coupon.createMany({
    data: [
      { code: "WELCOME10", percentOff: 10, maxUses: 500, expiresAt: new Date("2026-12-31"), active: true },
      { code: "LAGOS5K", amountOffMinor: price(5000), maxUses: 200, expiresAt: new Date("2026-01-01"), active: true },
      { code: "FIRST10", percentOff: 10, maxUses: 0, active: true },
    ],
  })

  // The editable platform default (D-081) — same 10% as the hard default,
  // so the fees console has a real row to show and nothing verified moves.
  await prisma.platformSetting.create({
    data: { key: "commission.default", valueJson: 1000 },
  })

  // --- Historical disputes (Step 14) --------------------------------------
  // Two fully-adjudicated cases so the console, the thread UI and the
  // dispute-rate metric have real history on a fresh database. Both use
  // the PRODUCTION journal shapes (D-073): the partial refund is the
  // 4-line escrow drain, the full refund the 2-line reversal. Amaka's
  // verified Step-13 numbers are deliberately untouched — the two new
  // orders belong to Chinedu and Fatima, whose dispute rates now derive
  // from these rows like production would.
  let disputesSeeded = 0
  let chineduDisputeOrder: { id: string; number: string } | null = null

  {
    // Chinedu — PARTIAL_REFUND: collar/sleeve issues on a senator,
    // customer keeps the (repairable) garment, ₦10,000 back.
    const listing = listingBySlug.get("senator-style-precision-cut")!
    const feeBps = chineduProfile.commissionBps ?? 1000
    const subtotalMinor = price(48000)
    const deliveryFeeMinor = price(2000)
    const totalMinor = subtotalMinor + deliveryFeeMinor
    const refundMinor = price(10000)
    const feeMinor = Math.round(((subtotalMinor - refundMinor) * feeBps) / 10_000)
    const keptMinor = totalMinor - refundMinor - feeMinor

    const placedAt = new Date(Date.now() - 35 * DAY - 5 * HOUR)
    const paidAt = new Date(placedAt.getTime() + 80 * MIN)
    const deliveredAt = new Date(placedAt.getTime() + 12 * DAY)
    const disputedAt = new Date(deliveredAt.getTime() + 6 * HOUR)
    const resolvedAt = new Date(disputedAt.getTime() + 2 * DAY)
    const number = `ET-${(orderSeq++).toString(36).toUpperCase().padStart(6, "0")}`

    const order = await prisma.order.create({
      data: {
        number,
        customerId: halima.id,
        tailorId: chineduProfile.id,
        status: "COMPLETED",
        subtotalMinor,
        deliveryFeeMinor,
        platformFeeMinor: feeMinor,
        totalMinor,
        currency: NGN,
        dueDate: new Date(placedAt.getTime() + 12 * DAY),
        fulfilment: "TAILOR_DELIVERY",
        createdAt: placedAt,
        items: { create: { listingId: listing.id, quantity: 1, priceMinor: subtotalMinor, refImages: [] } },
      },
    })
    chineduDisputeOrder = { id: order.id, number }
    await prisma.orderEvent.createMany({
      data: [
        { orderId: order.id, status: "REQUESTED", actorId: halima.id, note: "Order placed", createdAt: placedAt },
        { orderId: order.id, status: "ACCEPTED", actorId: chinedu.id, note: "Order accepted — the customer pays into escrow next.", createdAt: new Date(placedAt.getTime() + 30 * MIN) },
        { orderId: order.id, status: "PAID_ESCROW", actorId: null, note: "Escrow deposit received (Paystack)", createdAt: paidAt },
        { orderId: order.id, status: "IN_PROGRESS", actorId: chinedu.id, note: "Work started", createdAt: new Date(paidAt.getTime() + 1 * DAY) },
        { orderId: order.id, status: "READY_FOR_DELIVERY", actorId: chinedu.id, note: "Work finished — ready for hand-over", createdAt: new Date(deliveredAt.getTime() - 1 * DAY) },
        { orderId: order.id, status: "DELIVERED", actorId: chinedu.id, note: "Delivered to the customer (confirmation code verified)", createdAt: deliveredAt },
        { orderId: order.id, status: "DISPUTED", actorId: halima.id, note: "Dispute opened — escrow is frozen while the platform reviews: collar sits uneven and the left sleeve is 2cm short.", createdAt: disputedAt },
        { orderId: order.id, status: "COMPLETED", actorId: admin.id, note: `Dispute ruling — partial refund of ₦${(refundMinor / 100).toLocaleString("en-NG")} to the customer, ₦${(keptMinor / 100).toLocaleString("en-NG")} kept by the tailor, ₦${(feeMinor / 100).toLocaleString("en-NG")} platform fee: the collar deviation is visible in the evidence, but the fabric and cutting match the listing.`, createdAt: resolvedAt },
      ],
    })
    await prisma.payment.create({
      data: { orderId: order.id, provider: "paystack", providerRef: `seed-${number.toLowerCase()}`, amountMinor: totalMinor, kind: "ESCROW_DEPOSIT", status: "SUCCESS", createdAt: paidAt },
    })
    await prisma.ledgerEntry.createMany({
      data: [
        { account: "CASH", debitMinor: totalMinor, creditMinor: 0, memo: `provider settlement — ${number}`, orderId: order.id, createdAt: paidAt },
        { account: "ESCROW", debitMinor: 0, creditMinor: totalMinor, memo: `escrow held — ${number}`, orderId: order.id, createdAt: paidAt },
        { account: "ESCROW", debitMinor: totalMinor, creditMinor: 0, memo: `escrow resolved — ${number} (dispute ruling: collar deviation, partial refund)`, orderId: order.id, createdAt: resolvedAt },
        { account: "CASH", debitMinor: 0, creditMinor: refundMinor, memo: `partial refund paid out — ${number}`, orderId: order.id, createdAt: resolvedAt },
        { account: "PLATFORM_FEE", debitMinor: 0, creditMinor: feeMinor, memo: `platform commission — ${number}`, orderId: order.id, createdAt: resolvedAt },
        { account: "TAILOR_AVAILABLE", debitMinor: 0, creditMinor: keptMinor, memo: `owed to tailor — ${number} (kept share after partial refund)`, orderId: order.id, createdAt: resolvedAt },
      ],
    })
    const dispute = await prisma.dispute.create({
      data: {
        orderId: order.id,
        openedBy: halima.id,
        reason: "The collar sits uneven on the neck and the left sleeve is a good 2cm shorter than the right. I asked for it to be fixed before delivery.",
        evidence: [],
        status: "RESOLVED",
        resolution: "PARTIAL_REFUND",
        refundMinor,
        resolvedBy: admin.id,
        resolvedAt,
        createdAt: disputedAt,
        updatedAt: resolvedAt,
      },
    })
    await prisma.disputeMessage.createMany({
      data: [
        { disputeId: dispute.id, authorId: halima.id, role: "CUSTOMER", body: "The collar sits uneven on the neck and the left sleeve is a good 2cm shorter than the right. I asked for it to be fixed before delivery.", photos: [], createdAt: disputedAt },
        { disputeId: dispute.id, authorId: chinedu.id, role: "TAILOR", body: "The sleeve discrepancy is on me — the pattern was cut before the final measurement update came through on chat. I can correct both issues in three days if the customer is willing.", photos: [], createdAt: new Date(disputedAt.getTime() + 4 * HOUR) },
        { disputeId: dispute.id, authorId: halima.id, role: "CUSTOMER", body: "I need it for this weekend, so a rework won't land in time. A partial refund so my own repair tailor can fix it works better for me.", photos: [], createdAt: new Date(disputedAt.getTime() + 6 * HOUR) },
        { disputeId: dispute.id, authorId: admin.id, role: "ADMIN", body: `Ruling — partial refund to the customer (₦${(refundMinor / 100).toLocaleString("en-NG")} refunded): the collar deviation is clear in the evidence, but the fabric and cutting match the listing. The kept share reflects the wearable garment and the tailor's acknowledged pattern error.`, photos: [], createdAt: resolvedAt },
      ],
    })
    disputesSeeded++
  }

  {
    // Fatima — FULL_REFUND: wrong fabric shipped entirely, order REFUNDED.
    const listing = listingBySlug.get("evening-occasion-gown")!
    const subtotalMinor = price(62000)
    const totalMinor = subtotalMinor

    const placedAt = new Date(Date.now() - 52 * DAY - 2 * HOUR)
    const paidAt = new Date(placedAt.getTime() + 55 * MIN)
    const disputedAt = new Date(paidAt.getTime() + 5 * DAY)
    const resolvedAt = new Date(disputedAt.getTime() + 2 * DAY)
    const number = `ET-${(orderSeq++).toString(36).toUpperCase().padStart(6, "0")}`

    const order = await prisma.order.create({
      data: {
        number,
        customerId: bisi.id,
        tailorId: fatimaProfile.id,
        status: "REFUNDED",
        subtotalMinor,
        deliveryFeeMinor: 0,
        platformFeeMinor: 0,
        totalMinor,
        currency: NGN,
        dueDate: new Date(placedAt.getTime() + 24 * DAY),
        fulfilment: "PICKUP",
        createdAt: placedAt,
        items: { create: { listingId: listing.id, quantity: 1, priceMinor: subtotalMinor, refImages: [] } },
      },
    })
    await prisma.orderEvent.createMany({
      data: [
        { orderId: order.id, status: "REQUESTED", actorId: bisi.id, note: "Order placed", createdAt: placedAt },
        { orderId: order.id, status: "ACCEPTED", actorId: fatima.id, note: "Order accepted — the customer pays into escrow next.", createdAt: new Date(placedAt.getTime() + 10 * MIN) },
        { orderId: order.id, status: "PAID_ESCROW", actorId: null, note: "Escrow deposit received (Paystack)", createdAt: paidAt },
        { orderId: order.id, status: "IN_PROGRESS", actorId: fatima.id, note: "Work started", createdAt: new Date(paidAt.getTime() + 1 * DAY) },
        { orderId: order.id, status: "DISPUTED", actorId: bisi.id, note: "Dispute opened — escrow is frozen while the platform reviews: the gown arrived in polyester crepe-back, not the matte crepe in the listing photos.", createdAt: disputedAt },
        { orderId: order.id, status: "REFUNDED", actorId: admin.id, note: `Dispute ruling — full refund (₦${(totalMinor / 100).toLocaleString("en-NG")} returned from escrow): the fabric delivered does not match the listing.`, createdAt: resolvedAt },
      ],
    })
    await prisma.payment.create({
      data: { orderId: order.id, provider: "paystack", providerRef: `seed-${number.toLowerCase()}`, amountMinor: totalMinor, kind: "ESCROW_DEPOSIT", status: "SUCCESS", createdAt: paidAt },
    })
    await prisma.ledgerEntry.createMany({
      data: [
        { account: "CASH", debitMinor: totalMinor, creditMinor: 0, memo: `provider settlement — ${number}`, orderId: order.id, createdAt: paidAt },
        { account: "ESCROW", debitMinor: 0, creditMinor: totalMinor, memo: `escrow held — ${number}`, orderId: order.id, createdAt: paidAt },
        { account: "ESCROW", debitMinor: totalMinor, creditMinor: 0, memo: `escrow refunded — ${number} (dispute ruling: wrong fabric)`, orderId: order.id, createdAt: resolvedAt },
        { account: "CASH", debitMinor: 0, creditMinor: totalMinor, memo: `refund paid out — ${number}`, orderId: order.id, createdAt: resolvedAt },
      ],
    })
    const dispute = await prisma.dispute.create({
      data: {
        orderId: order.id,
        openedBy: bisi.id,
        reason: "The gown arrived in polyester crepe-back instead of the matte crepe shown in the listing. Under studio lighting it looks completely different.",
        evidence: [],
        status: "RESOLVED",
        resolution: "FULL_REFUND",
        refundMinor: totalMinor,
        resolvedBy: admin.id,
        resolvedAt,
        createdAt: disputedAt,
        updatedAt: resolvedAt,
      },
    })
    await prisma.disputeMessage.createMany({
      data: [
        { disputeId: dispute.id, authorId: bisi.id, role: "CUSTOMER", body: "The gown arrived in polyester crepe-back instead of the matte crepe shown in the listing. Under studio lighting it looks completely different.", photos: [], createdAt: disputedAt },
        { disputeId: dispute.id, authorId: fatima.id, role: "TAILOR", body: "My fabric supplier swapped two bolts and I did not catch it before cutting — this is entirely on my workshop, not the customer. I have no objection to a full refund and I am changing suppliers.", photos: [], createdAt: new Date(disputedAt.getTime() + 3 * HOUR) },
        { disputeId: dispute.id, authorId: admin.id, role: "ADMIN", body: "Ruling — full refund of ₦62,000 to the customer: the delivered fabric does not match the listing, and the tailor does not contest it. The refund returns to the original payment method.", photos: [], createdAt: resolvedAt },
      ],
    })
    disputesSeeded++
  }

  // Metrics from the same engine production uses (Step 12). Runs on the
  // app's db client (tsconfig paths resolve under bun), after the seed
  // client's writes complete — sequential, so no SQLite lock contention.
  await prisma.$disconnect()
  const { recomputeTailorMetrics } = await import("../src/lib/performance")
  const { db } = await import("../src/lib/db")

  // --- Moderation history (Step 15, D-086) --------------------------------
  // One HIDDEN review (approved=false — excluded from the aggregate by the
  // recompute below) on Chinedu's dispute order: the story is a customer
  // who posted an off-topic rant after the ruling, which an admin hid.
  // One REPORTED review: an audit row on the first historical review —
  // the audit log is the report store (D-082), and this is what the
  // flags console and the reviews console's reported-first ordering read.
  if (chineduDisputeOrder) {
    await db.review.create({
      data: {
        orderId: chineduDisputeOrder.id,
        rating: 2,
        fit: 2,
        quality: 3,
        communication: 2,
        timeliness: 4,
        body: "Ranting follow-up the administrator hid: the ruling was fair, I was just angry that week. The repair allowance worked out in the end.",
        photos: [],
        approved: false,
        createdAt: new Date(Date.now() - 30 * DAY),
      },
    })
  }
  if (firstReview) {
    await db.auditLog.create({
      data: {
        actorId: ngozi.id,
        action: "review.reported",
        target: `review:${firstReview.id}`,
        meta: { orderNumber: firstReview.orderNumber, reason: "Mentions a phone number for repeat orders — looks like off-platform steering." },
        createdAt: new Date(Date.now() - 2 * DAY),
      },
    })
  }

  // --- Historical payouts (Step 13) ---------------------------------------
  // Each ACTIVE tailor gets 1–2 fully-settled PAID payouts with the
  // complete two-phase journal (reserve → settle), spread over the past
  // months so the earnings chart and statements carry real history.
  // Amaka's withdrawals went to a previous UBA account (the bank snapshot
  // on the payout rows keeps that truthful) — her current GTBank account
  // has never received a payout, which is exactly the state the spec §8
  // hold-to-confirm flow guards. Balances are computed with the SAME
  // attribution helper the earnings page uses, so the seed can never
  // overdraw a tailor.
  const { tailorAvailableMinor } = await import("../src/lib/ledger")
  const payoutPlans = [
    {
      profile: amakaProfile,
      share: 0.4,
      bankCode: "033",
      last4: "7719",
      daysAgo: [68, 26],
      reason: "Monthly withdrawal",
    },
    {
      profile: chineduProfile,
      share: 0.55,
      bankCode: "011",
      last4: "8871",
      daysAgo: [81, 39],
      reason: "Workshop rent",
    },
    {
      profile: fatimaProfile,
      share: 0.5,
      bankCode: "058",
      last4: "2210",
      daysAgo: [11],
      reason: "Fabric restock",
    },
  ]
  let payoutsSeeded = 0
  for (const plan of payoutPlans) {
    const available = await tailorAvailableMinor(db, plan.profile.id)
    if (available < 1_000_000) continue // nothing meaningful to withdraw
    const per = Math.floor((available * plan.share) / plan.daysAgo.length / 100) * 100
    if (per < 100_000) continue // keep each seeded payout ≥ ₦1,000
    for (let i = 0; i < plan.daysAgo.length; i++) {
      const requestedAt = new Date(Date.now() - plan.daysAgo[i] * DAY - 6 * HOUR)
      const settledAt = new Date(requestedAt.getTime() + 3 * HOUR)
      const reference = `ETY-SEED-${plan.profile.slug.toUpperCase().replace(/-/g, "")}-${i + 1}`
      const payout = await db.payout.create({
        data: {
          tailorId: plan.profile.id,
          amountMinor: per,
          currency: "NGN",
          status: "PAID",
          provider: "paystack",
          providerRef: reference,
          reason: plan.reason,
          bankCode: plan.bankCode,
          accountNumberLast4: plan.last4,
          attempts: 1,
          processedAt: settledAt,
          createdAt: requestedAt,
          updatedAt: settledAt,
        },
      })
      await db.ledgerEntry.createMany({
        data: [
          { account: "TAILOR_AVAILABLE", debitMinor: per, creditMinor: 0, memo: `payout reserved — ${reference}`, payoutId: payout.id, createdAt: requestedAt },
          { account: "PAYOUTS", debitMinor: 0, creditMinor: per, memo: `payout in flight — ${reference}`, payoutId: payout.id, createdAt: requestedAt },
          { account: "PAYOUTS", debitMinor: per, creditMinor: 0, memo: `payout sent to bank — ${reference}`, payoutId: payout.id, createdAt: settledAt },
          { account: "CASH", debitMinor: 0, creditMinor: per, memo: `transfer settled — ${reference}`, payoutId: payout.id, createdAt: settledAt },
        ],
      })
      payoutsSeeded++
    }
    console.log(
      `[seed] ${plan.profile.businessName}: paid out ${plan.daysAgo.length}× ${per} from an available ${(available / 100).toLocaleString("en-NG")} naira`,
    )
  }

  // One FAILED payout (Step 15, D-086): reserved, then reversed by the
  // provider's rejection — the exact Step 13 journal pair, net zero on
  // every balance. This is the row the payouts console's Retry acts on;
  // Amaka's verified earnings are untouched by construction.
  {
    // 9 days ago: outside the weekly auto-payout window, so Sweep A
    // still auto-pays Amaka in the check suite (her latest payout must
    // not read as "paid recently"); terminal for the retry sweep via
    // attempts = retryMax regardless of age.
    const failedAt = new Date(Date.now() - 9 * DAY - 3 * HOUR)
    const requestedAt = new Date(failedAt.getTime() - 2 * HOUR)
    const reference = "ETY-SEED-AMAKAO-FAILED"
    const amountMinor = price(45000)
    const failedPayout = await db.payout.create({
      data: {
        tailorId: amakaProfile.id,
        amountMinor,
        currency: "NGN",
        status: "FAILED",
        provider: "paystack",
        providerRef: reference,
        reason: "bank rejected the transfer — destination account frozen",
        bankCode: "033",
        accountNumberLast4: "7719",
        // Terminal for the automatic retry sweep (attempts = retryMax),
        // but an administrator can still retry it by hand from the
        // console — exactly the D-084 story. attempts < retryMax would
        // let the sweep re-arm it during check runs, which blocks the
        // auto-payout leg for Amaka (one in-flight payout per tailor).
        attempts: 3,
        processedAt: failedAt,
        createdAt: requestedAt,
        updatedAt: failedAt,
      },
    })
    await db.ledgerEntry.createMany({
      data: [
        { account: "TAILOR_AVAILABLE", debitMinor: amountMinor, creditMinor: 0, memo: `payout reserved — ${reference}`, payoutId: failedPayout.id, createdAt: requestedAt },
        { account: "PAYOUTS", debitMinor: 0, creditMinor: amountMinor, memo: `payout in flight — ${reference}`, payoutId: failedPayout.id, createdAt: requestedAt },
        { account: "PAYOUTS", debitMinor: amountMinor, creditMinor: 0, memo: `payout in flight — ${reference}`, payoutId: failedPayout.id, createdAt: failedAt },
        { account: "TAILOR_AVAILABLE", debitMinor: 0, creditMinor: amountMinor, memo: `payout failed (transfer.failed) — returned — ${reference}`, payoutId: failedPayout.id, createdAt: failedAt },
      ],
    })
    // The terminal-failure alerts, as notifyAdmins/notifyTailor would
    // post them live (D-068 ladder).
    await db.notification.createMany({
      data: [
        {
          userId: admin.id,
          type: "payout.failed",
          payload: {
            title: "A payout failed terminally",
            body: `${amakaProfile.businessName}: bank rejected the transfer — destination account frozen (3/3 attempts). Retry it from the payouts console.`,
            href: "/admin/payouts",
            orderId: null,
          },
          createdAt: failedAt,
        },
        {
          userId: amaka.id,
          type: "payout.failed",
          payload: {
            title: "Your payout failed",
            body: "Your bank rejected the transfer (destination account frozen). Update your bank details and request the payout again, or contact support.",
            href: "/studio/earnings",
            orderId: null,
          },
          createdAt: failedAt,
        },
      ],
    })
  }

  // --- Custom request board (D-112) --------------------------------------
  // Demo briefs so the board shows a living marketplace on first run:
  // two OPEN briefs with waiting bids, one CLOSED for the outcome states.
  // refImages reuse the static portfolio art (same URLs the listings use).
  {
    const day = 24 * 3600_000
    const now = Date.now()
    const briefs = [
      {
        customerId: ngozi.id,
        categoryId: cat["traditional-wear"],
        title: "Aso-ebi set for six — emerald lace with gold accents",
        description:
          "Wedding in December on the mainland. Six women: two full-length gowns, four two-piece (blouse + wrapper). Emerald green lace with gold thread accents, matching headties included in the count. I have the lace already — pickup from me in Surulere or I can drop it at the studio. Inspiration photos attached; open to a designer's take on the neckline.",
        budgetMinor: 350_000,
        deadline: new Date(now + 45 * day),
        fabricSource: "CUSTOMER",
        refImages: ["/img/portfolio/ankara-dress.svg", "/img/portfolio/iro-buba.svg"],
        measurements: null as null,
        status: "OPEN" as const,
        createdAt: new Date(now - 3 * day),
        expiresAt: new Date(now + 11 * day),
        bids: [
          { profile: amakaProfile, amountMinor: 342_000, days: 21, note: "Count me in — I can start with a toile for the gowns next week. Gold accents machine-embroidered to match the lace.", status: "PENDING" as const, at: new Date(now - 2 * day) },
          { profile: fatimaProfile, amountMinor: 368_000, days: 18, note: "I'd source a heavier gold trim for the wrappers — slightly above budget but the finish photographs beautifully. Fittings at my Ikeja studio.", status: "PENDING" as const, at: new Date(now - 1 * day) },
        ],
      },
      {
        customerId: bisi.id,
        categoryId: cat["suits"],
        title: "Three-piece navy wedding suit, slim fit",
        description:
          "Groom's suit for a March wedding — navy, slim fit, peak lapels. Fabric not bought yet, so include sourcing in your bid. I'm 1.82m, broad shoulders; can share measurements after we agree. Lagos-based, flexible on fittings.",
        budgetMinor: 180_000,
        deadline: new Date(now + 60 * day),
        fabricSource: "TAILOR",
        refImages: ["/img/portfolio/suit.svg"],
        measurements: null as null,
        status: "OPEN" as const,
        createdAt: new Date(now - 1 * day),
        expiresAt: new Date(now + 13 * day),
        bids: [
          { profile: chineduProfile, amountMinor: 175_000, days: 14, note: "Peak lapels are my house speciality. I source the navy from Katanga — three options to pick from at the first fitting. Includes pressing and a garment bag.", status: "PENDING" as const, at: new Date(now - 20 * 3600_000) },
        ],
      },
      {
        customerId: kelechi.id,
        categoryId: cat["alterations"],
        title: "Re-bead a caftan neckline (beads supplied)",
        description:
          "Vintage caftan, the neckline beads came loose after washing. I have most of the original beads. Just need the neckline re-strung and reinforced so it holds.",
        budgetMinor: 25_000,
        deadline: null,
        fabricSource: "CUSTOMER",
        refImages: [] as string[],
        measurements: null as null,
        status: "CLOSED" as const,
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
          currency: "NGN",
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
            currency: "NGN",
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
      `[seed] request board: ${briefs.length} briefs (${briefs.filter((b) => b.status === "OPEN").length} open, ${briefs.reduce((s, b) => s + b.bids.length, 0)} waiting bids)`,
    )
  }

  for (const profile of [amakaProfile, chineduProfile, fatimaProfile]) {
    const m = await recomputeTailorMetrics(profile.id)
    console.log(
      `[seed] ${profile.businessName}: rating ${m.ratingAvg} (${m.ratingCount}), completion ${m.completionRate ?? "—"}, on-time ${m.onTimeRate ?? "—"}, response ${m.responseMinutesAvg ?? "—"} min`,
    )
  }
  await db.$disconnect()

  console.log(
    `Seeded ${categories.length} categories, 9 users, 5 tailors (3 ACTIVE, 1 PENDING_REVIEW, 1 DRAFT dual-role), ` +
      `${listings.length} listings, ${portfolio.length} portfolio items, ` +
      `${HISTORY.length} historical orders (${completedSeeded} completed, ${reviewsSeeded} reviews + 1 hidden, ${journalsSeeded} ledger lines, ${payoutsSeeded} settled payouts + 1 failed, ${disputesSeeded} resolved disputes, 3 coupons, 1 commission setting, 1 review report).`,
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
