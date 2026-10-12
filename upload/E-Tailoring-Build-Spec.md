# E Tailoring — Marketplace Build Specification for an AI Builder

> **How to use this file:** Give this whole document to your AI coding agent (Claude Code, Cursor, etc.) as the project brief. Build in the order in Section 14. The design and motion rules (Sections 7–12) are requirements, not suggestions.

---

## 0. Product Summary & Assumptions

**What it is:** A two-sided marketplace, "Jumia for tailoring." Customers browse tailors and services, place a job (custom garment or alteration), pay into escrow, and track it to delivery. Independent tailors list their services, accept jobs, and get paid out minus a platform commission. The platform (admin) verifies tailors, holds funds, resolves disputes, and takes a cut.

**Three roles:** `CUSTOMER`, `TAILOR`, `ADMIN`.

**Assumptions (edit before handing to the AI):**
- Market is similar to Jumia's: mobile-first, many users on mid-range phones and slow networks, WhatsApp-heavy communication. Default payments: **Paystack** (cards, bank transfer, USSD), with Flutterwave or Stripe swappable behind a payment-provider interface. Default currency NGN, configurable.
- Platform holds customer money in **escrow** and releases it to the tailor after the customer confirms delivery (or an auto-release window passes).
- Fulfilment options: customer drop-off/pick-up at the tailor, tailor pick-up/delivery, or courier. Courier integration is phase 2; v1 supports drop-off and tailor-arranged delivery.
- Commission is a configurable percentage (default 10%) taken on release.
- Tailors are individuals or small shops; each tailor has one storefront page.

---

## 1. Tech Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 14+ (App Router, TypeScript, Server Components by default) |
| Styling | Tailwind CSS + CSS variable tokens |
| UI primitives | Radix UI / Base UI (accessible, unstyled) |
| Motion | CSS transitions first; `motion` (Framer Motion) only for springs/gestures/layout |
| Toasts / drawers | `sonner`, `vaul` |
| Forms | React Hook Form + Zod |
| Database | PostgreSQL + Prisma (PostGIS or lat/lng + haversine for distance search) |
| Search | Postgres full-text + trigram to start; Meilisearch/Typesense later |
| Auth | NextAuth (Auth.js): phone OTP + email + Google; role-based access |
| Payments | Provider interface; Paystack default; escrow ledger in our DB |
| Notifications | Email (Resend), SMS/WhatsApp (Termii/Twilio), web push, in-app |
| Realtime | Server-Sent Events or Pusher/Ably for chat and order updates |
| Files | S3-compatible storage + image CDN (reference photos, portfolios, ID docs; private bucket for KYC) |
| Background jobs | Inngest / Trigger.dev / BullMQ (escrow auto-release, reminders, payouts) |
| Hosting | Vercel + managed Postgres + Redis |
| Testing | Vitest (unit), Playwright (order + payment flows) |

---

## 2. Information Architecture & Routes

### Public / Customer
- `/` — Home: search bar, categories, top-rated tailors, featured work, how it works, tailor-signup CTA
- `/search` — results with filters (category, price range, rating, distance, turnaround, verified, availability)
- `/tailors/[slug]` — tailor storefront: bio, portfolio, services, reviews, response time, location, availability
- `/services/[slug]` — service listing detail (price, turnaround, what's included, fabric options, add-ons)
- `/categories/[slug]` — Suits, Dresses, Traditional wear, Uniforms, Alterations, Repairs, Bridal, Kids, etc.
- `/how-it-works`, `/help`, `/legal/*`
- `/cart` — multiple items from one tailor per cart (separate carts per tailor)
- `/checkout` — measurements, fulfilment, payment
- `/account` — overview
- `/account/orders`, `/account/orders/[id]` — status, chat, milestones, delivery, dispute
- `/account/measurements` — saved profiles
- `/account/addresses`, `/account/saved` (wishlist/favorite tailors), `/account/settings`
- `/messages` — all conversations

### Tailor dashboard (`/studio`)
- `/studio/onboarding` — profile, KYC, bank details, portfolio, sample services
- `/studio` — overview: new requests, jobs due, earnings, rating
- `/studio/listings` — create/edit services, packages, add-ons, pricing, turnaround, capacity
- `/studio/orders` — request inbox, kanban by status, table view
- `/studio/orders/[id]` — customer measurements, reference images, quote/counter-offer, milestones, deliver
- `/studio/calendar` — workload, capacity, days off
- `/studio/earnings` — balance, pending escrow, payouts, statements
- `/studio/reviews`, `/studio/messages`, `/studio/settings`

### Admin (`/admin`)
- Dashboard (GMV, orders, take rate, disputes, new tailors)
- Tailor verification queue (KYC review, approve/reject/suspend)
- Listings moderation
- Orders and escrow ledger
- Disputes console
- Payouts (approve/retry/export)
- Categories, fees, commission rules, promotions/coupons
- Users, reviews moderation, reports/flags
- Content (CMS for homepage banners, FAQ), settings, audit log

---

## 3. Core Features

### 3.1 Accounts, roles, onboarding
- Sign-up by phone OTP or email; customers can browse without an account and are prompted at checkout.
- One user can be both a customer and a tailor (role switch in the header).
- **Tailor onboarding wizard:** business name, bio, categories, location (address + map pin), service area/delivery radius, working hours, portfolio (min 5 photos), ID verification (KYC document + selfie), bank account for payouts (name-verified via payment provider), agreement to terms.
- Tailor statuses: `DRAFT → PENDING_REVIEW → ACTIVE → SUSPENDED / REJECTED`. Only `ACTIVE` tailors appear in search.
- Badges: Verified, Top Rated, Fast Responder, New.

### 3.2 Listings (services)
- Tailor creates listings with title, category, description, photos/video, base price (or "from" price), price modifiers (fabric supplied by customer vs by tailor, rush fee, lining, embroidery, etc.), turnaround days, revisions included, and measurement requirements.
- Packages (Basic / Standard / Premium) and add-ons.
- Capacity control: max concurrent jobs, blackout dates; the listing auto-pauses when at capacity.
- Platform category schema defines which measurement fields a listing requires (e.g., trousers need waist, hip, inseam, thigh).

### 3.3 Discovery & search
- Keyword search with typo tolerance, category browse, filters, sort (relevance, rating, price, nearest, fastest).
- Nearby tailors using lat/lng distance; "use my location" or a manual area picker.
- Tailor storefront SEO pages; structured data (`LocalBusiness`, `Product`/`Service`, `AggregateRating`).
- Save/favorite tailors and listings; recently viewed.

### 3.4 Measurements
- Saved profiles per customer ("Me", "Husband", "Daughter"), cm/in toggle, with illustrated "how to measure" hints and a short video.
- Snapshot of measurements is frozen into the order at checkout (versioned, never silently overwritten).
- Tailor can request a re-measure or propose an in-person measurement appointment.
- Optional fit-assist: photo guide only (no body-scan features in v1).

### 3.5 Order flow (the heart of the system)

Two ways to start a job:
1. **Direct purchase** of a listing/package at its listed price.
2. **Custom request / quote** — customer describes the job (photos, fabric, deadline, budget); selected tailor(s) send quotes. Optionally a **job board**: customer posts a request and multiple tailors bid (phase 2, keep schema ready).

**Status pipeline:**
`REQUESTED → QUOTED (optional) → ACCEPTED → PAID_ESCROW → IN_PROGRESS → READY_FOR_FITTING (optional) → ADJUSTMENTS (optional) → READY_FOR_DELIVERY → DELIVERED → COMPLETED` plus `CANCELLED`, `DISPUTED`, `REFUNDED`.

- Tailor has a response SLA (e.g., 24h) to accept/decline; auto-expire and notify the customer afterward.
- **Milestones** for larger jobs: tailor posts progress photos at agreed stages (cutting, first fitting, finishing); customer approves or comments.
- **Revision rounds** included per listing; extra revisions can be priced by the tailor.
- **Delivery confirmation:** customer taps "Received, looks good" to complete; otherwise an auto-complete timer (default 72h after delivery) releases funds unless a dispute is opened.
- Every status change is written to an immutable event log and triggers notifications.

### 3.6 Payments, escrow & payouts
- Customer pays at order acceptance (full amount, or deposit + balance for large jobs). Funds are held in a **platform escrow ledger**, not given to the tailor.
- On completion: platform fee deducted → tailor's available balance is credited → payout to the tailor's bank (scheduled or on-demand, with minimum threshold).
- Double-entry ledger tables (`LedgerEntry`) so every naira/dollar is traceable; no editing of rows, only reversing entries.
- Webhooks are the source of truth for payment state; idempotency keys on all payment calls.
- Refunds: full/partial, triggered by cancellation rules, tailor decline, or dispute outcome.
- Coupons/promo codes funded by the platform.
- Receipts and invoices for customers; earnings statements for tailors.

### 3.7 Messaging
- 1:1 chat per order (and pre-order inquiry per listing), image attachments, read receipts, typing indicator, push/email/SMS fallback.
- **Off-platform leakage guardrails:** detect phone numbers/emails/links in pre-payment chat and nudge users to keep communication and payment on-platform (clearly worded, not accusatory).
- Reporting and blocking.

### 3.8 Reviews & trust
- Only customers with a `COMPLETED` order can review (rating 1–5 across fit, quality, communication, timeliness + text + photos). Tailors can reply once.
- Tailor performance score: completion rate, on-time rate, response time, dispute rate. Poor performance triggers warnings, then suspension.
- Verified badge only after KYC approval.

### 3.9 Disputes
- Customer can open a dispute after delivery (within a configurable window) with reason + photo evidence; tailor responds; both can add evidence.
- Admin reviews and rules: full refund, partial refund, redo, or release to tailor. Funds stay frozen in escrow while disputed.
- Outcomes feed the tailor's performance score.

### 3.10 Delivery / fulfilment
- Options per listing: customer drop-off, pick-up from tailor, tailor delivers, or courier (phase 2: courier API with tracking).
- Address book with map pin; delivery fee set by tailor or computed from distance.
- Proof of delivery: photo + customer confirmation code (OTP).

### 3.11 Notifications
- Channels: in-app, push, email, SMS/WhatsApp. User-level preferences per event type.
- Key events: new request, quote received, order accepted/declined, payment received, milestone posted, status changed, message received, due-date reminders, delivery, payout sent, dispute opened/resolved.

### 3.12 Admin operations
- KYC review with side-by-side ID/selfie, reason codes for rejection.
- Listing and review moderation, fraud flags (repeat refunds, off-platform leakage, duplicate accounts).
- Escrow and payout reconciliation reports; CSV export.
- Fee and commission rules per category or per tailor tier; promo management.
- Audit log of every admin action.

### 3.13 Non-functional
- Mobile-first, works well on slow 3G/4G: small bundles, image optimization, skeletons, offline-tolerant forms (retry queue), low-data mode.
- Lighthouse ≥ 90 (mobile) on public pages.
- WCAG 2.2 AA.
- Security: RBAC enforced server-side on every route/action, row-level ownership checks, rate limiting, CSRF protection, signed upload URLs, private KYC storage with access logging, PII encryption at rest where feasible.
- Data export/delete on request; clear privacy policy and marketplace terms.
- i18n-ready (English first; leave room for Yoruba/Hausa/Igbo/French) and multi-currency-ready.

---

## 4. Data Model (Prisma sketch)

```prisma
enum Role { CUSTOMER TAILOR ADMIN }
enum TailorStatus { DRAFT PENDING_REVIEW ACTIVE SUSPENDED REJECTED }
enum OrderStatus {
  REQUESTED QUOTED ACCEPTED PAID_ESCROW IN_PROGRESS READY_FOR_FITTING
  ADJUSTMENTS READY_FOR_DELIVERY DELIVERED COMPLETED CANCELLED DISPUTED REFUNDED
}
enum PayoutStatus { PENDING PROCESSING PAID FAILED }
enum DisputeStatus { OPEN TAILOR_RESPONDED UNDER_REVIEW RESOLVED }

model User {
  id String @id @default(cuid())
  name String?
  email String? @unique
  phone String? @unique
  roles Role[]
  tailor TailorProfile?
  measurements MeasurementProfile[]
  addresses Address[]
  ordersAsCustomer Order[] @relation("CustomerOrders")
  createdAt DateTime @default(now())
}

model TailorProfile {
  id String @id @default(cuid())
  userId String @unique
  slug String @unique
  businessName String
  bio String
  status TailorStatus @default(DRAFT)
  lat Float?
  lng Float?
  address String?
  serviceRadiusKm Int?
  maxConcurrentJobs Int @default(5)
  commissionBps Int?              // override platform default (basis points)
  ratingAvg Float @default(0)
  ratingCount Int @default(0)
  onTimeRate Float?
  responseMinutesAvg Int?
  verifiedAt DateTime?
  kyc KycSubmission?
  bank BankAccount?
  listings Listing[]
  portfolio PortfolioItem[]
  orders Order[] @relation("TailorOrders")
}

model KycSubmission { id String @id @default(cuid()) tailorId String @unique idDocUrl String selfieUrl String status String reviewedBy String? reason String? }
model BankAccount { id String @id @default(cuid()) tailorId String @unique bankCode String accountNumberLast4 String providerRecipientCode String }

model Category { id String @id @default(cuid()) slug String @unique name String parentId String? measurementFields String[] }

model Listing {
  id String @id @default(cuid())
  tailorId String
  categoryId String
  title String
  description String
  media String[]
  basePriceMinor Int
  turnaroundDays Int
  revisionsIncluded Int @default(1)
  fulfilment String[]            // DROPOFF, PICKUP, TAILOR_DELIVERY, COURIER
  active Boolean @default(true)
  packages ListingPackage[]
  addons ListingAddon[]
}
model ListingPackage { id String @id @default(cuid()) listingId String name String priceMinor Int turnaroundDays Int details String }
model ListingAddon { id String @id @default(cuid()) listingId String name String priceMinor Int }
model PortfolioItem { id String @id @default(cuid()) tailorId String image String beforeImage String? caption String? }

model MeasurementProfile { id String @id @default(cuid()) userId String label String unit String @default("cm") data Json version Int @default(1) createdAt DateTime @default(now()) }
model Address { id String @id @default(cuid()) userId String line1 String city String state String lat Float? lng Float? phone String? }

model Order {
  id String @id @default(cuid())
  number String @unique
  customerId String @relation("CustomerOrders")
  tailorId String @relation("TailorOrders")
  status OrderStatus @default(REQUESTED)
  items OrderItem[]
  measurementSnapshot Json?
  subtotalMinor Int
  deliveryFeeMinor Int @default(0)
  discountMinor Int @default(0)
  platformFeeMinor Int @default(0)
  totalMinor Int
  currency String
  dueDate DateTime?
  fulfilment String
  deliveryAddressId String?
  autoReleaseAt DateTime?
  events OrderEvent[]
  milestones Milestone[]
  quotes Quote[]
  payments Payment[]
  messages Message[]
  dispute Dispute?
  review Review?
  createdAt DateTime @default(now())
}
model OrderItem { id String @id @default(cuid()) orderId String listingId String packageId String? quantity Int @default(1) priceMinor Int notes String? fabricSource String? refImages String[] }
model Quote { id String @id @default(cuid()) orderId String amountMinor Int turnaroundDays Int note String? status String createdAt DateTime @default(now()) }
model Milestone { id String @id @default(cuid()) orderId String title String photos String[] customerApproved Boolean? note String? createdAt DateTime @default(now()) }
model OrderEvent { id String @id @default(cuid()) orderId String status OrderStatus actorId String? note String? createdAt DateTime @default(now()) }

model Payment { id String @id @default(cuid()) orderId String provider String providerRef String @unique amountMinor Int kind String status String createdAt DateTime @default(now()) }
model LedgerEntry { id String @id @default(cuid()) account String orderId String? payoutId String? debitMinor Int @default(0) creditMinor Int @default(0) memo String createdAt DateTime @default(now()) }  // append-only
model Payout { id String @id @default(cuid()) tailorId String amountMinor Int status PayoutStatus @default(PENDING) providerRef String? createdAt DateTime @default(now()) }

model Conversation { id String @id @default(cuid()) orderId String? listingId String? customerId String tailorId String messages Message[] }
model Message { id String @id @default(cuid()) conversationId String authorId String body String attachments String[] readAt DateTime? createdAt DateTime @default(now()) orderId String? }

model Review { id String @id @default(cuid()) orderId String @unique rating Int fit Int quality Int communication Int timeliness Int body String photos String[] tailorReply String? approved Boolean @default(true) }
model Dispute { id String @id @default(cuid()) orderId String @unique openedBy String reason String evidence String[] status DisputeStatus @default(OPEN) resolution String? refundMinor Int? resolvedBy String? }
model Coupon { id String @id @default(cuid()) code String @unique percentOff Int? amountOffMinor Int? maxUses Int? expiresAt DateTime? }
model Notification { id String @id @default(cuid()) userId String type String payload Json readAt DateTime? createdAt DateTime @default(now()) }
model AuditLog { id String @id @default(cuid()) actorId String action String target String meta Json createdAt DateTime @default(now()) }
```

Money is always stored as integer minor units with an explicit currency.

---

## 5. Key Business Rules

- A customer cannot pay a tailor directly outside escrow; all order payments go through the provider into the platform account.
- Platform fee = `commissionBps` (tailor override or platform default) of the order subtotal, computed at completion and recorded in the ledger.
- Cancellation matrix (configurable): before acceptance → full refund; after acceptance, before work starts → full refund minus provider fees; in progress → partial refund based on milestone progress, or tailor/admin decision; after delivery → dispute only.
- Tailor auto-decline if no response within SLA; repeated lapses lower search rank.
- Escrow auto-release: `DELIVERED` + 72h with no dispute → `COMPLETED` → ledger release → payout eligible.
- Payout schedule: weekly by default, on-demand above minimum; failed payouts retry with backoff and alert admin.
- Search ranking blends relevance, distance, rating, on-time rate, response time, and recency; verified and active tailors only.

---

## 6. Brand & Visual Direction

- **Mood:** trustworthy marketplace with a craft soul. Clear, fast, warm; fabric and thread textures; confident without luxury-brand coldness.
- **Trust signals everywhere:** verified badges, escrow protection copy ("Your money is held safely until you approve"), visible ratings, real portfolio photos.
- **Layout:** dense enough for browsing like a marketplace, spacious enough to feel premium. Photo-first cards.

### Design tokens (CSS variables)

```css
:root {
  --bg: #faf8f5;
  --surface: #ffffff;
  --surface-2: #f3efe9;
  --border: #e6e0d6;
  --text: #1c1a17;
  --text-muted: #6b655c;
  --accent: #8a3b2e;
  --accent-contrast: #ffffff;
  --success: #2f6f4e;
  --warning: #b7791f;
  --danger: #b42318;
  --info: #1f5f8b;

  --radius-sm: 8px; --radius-md: 12px; --radius-lg: 20px; --radius-full: 999px;

  --shadow-sm: 0 1px 2px rgb(28 26 23 / 0.06);
  --shadow-md: 0 4px 12px rgb(28 26 23 / 0.08), 0 1px 2px rgb(28 26 23 / 0.06);
  --shadow-lg: 0 16px 40px rgb(28 26 23 / 0.12);

  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px;
  --space-6: 24px; --space-8: 32px; --space-12: 48px; --space-16: 64px; --space-24: 96px;

  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  --ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
}

[data-theme="dark"] {
  --bg: #14120f; --surface: #1c1a17; --surface-2: #25221e; --border: #34302a;
  --text: #f3efe9; --text-muted: #a39b8f; --accent: #d98370;
}
```

### Typography
- Display: elegant serif (Fraunces or Cormorant Garamond) for headings and hero.
- UI/body: clean sans (Geist or Inter).
- Fluid scale with `clamp()`; body 16px minimum; tabular numerals for prices, measurements, order numbers.
- Self-host with `next/font`, `font-display: swap`.

### Layout
- Max width 1280px; responsive grid; 2-column product grid on mobile, 4–5 on desktop.
- Tap targets ≥ 44px. Sticky bottom bar on mobile for primary action ("Order now", "Send quote").
- Marketplace patterns: filter drawer on mobile, sticky filter sidebar on desktop, breadcrumbs, infinite scroll with "load more" fallback.

---

## 7. Motion System (Emil Kowalski design-engineering principles)

Every animation in the app must follow these rules. If an animation violates one, remove or fix it.

### 7.1 Philosophy
1. **Taste is trained.** Study why great interfaces feel good; don't just make them work.
2. **Unseen details compound.** Polish should mostly go unnoticed; correct behavior feels obvious.
3. **Beauty is leverage.** Good defaults and motion differentiate the product.

### 7.2 Decision framework (answer in order)

**1. Should it animate at all?** (frequency of use)

| Frequency | Decision |
|---|---|
| Hundreds of times/day (keyboard shortcuts, command palette) | No animation. Ever. |
| Tens of times/day (hover effects, list navigation) | Remove or drastically reduce |
| Occasional (modals, drawers, toasts) | Standard animation |
| Rare / first-time (onboarding, order placed, payout received) | Can add delight |

- Never animate keyboard-initiated actions.
- Tailor and admin dashboards are used all day: keep motion minimal and fast. Customer discovery pages can be more expressive.

**2. What is the purpose?** Valid: spatial consistency, state indication, explanation, feedback, preventing jarring changes. "It looks cool" is not enough for anything seen often.

**3. Which easing?**
- Entering/exiting → ease-out
- Moving/morphing on screen → ease-in-out
- Hover/color → `ease`
- Constant motion (progress, marquee) → `linear`
- Default → ease-out
- **Never ease-in for UI.** Use the custom curves from the tokens; don't use weak built-in curves. Pick alternatives from easing.dev or easings.co.

**4. How fast?**

| Element | Duration |
|---|---|
| Button press feedback | 100–160ms |
| Tooltips, small popovers | 125–200ms |
| Dropdowns, selects | 150–250ms |
| Modals, drawers | 200–500ms |
| Marketing / explanatory | can be longer |

**UI animations stay under 300ms.** Faster feels more responsive; perceived speed matters as much as real speed (faster spinners feel like faster loads).

### 7.3 Springs
- Use for drag with momentum, interruptible gestures, "alive" elements, decorative pointer tracking.
- Prefer `{ type: "spring", duration: 0.5, bounce: 0.2 }`; physics form (`mass/stiffness/damping`) only if more control is needed.
- Bounce 0.1–0.3 only, and avoid it in most UI. Allowed for drag-to-dismiss and playful moments.
- Springs keep velocity when interrupted; keyframes restart from zero.
- Decorative use only; never spring-animate functional numbers (prices, balances).

### 7.4 Core rules
- Pressable elements: `transform: scale(0.97)` on `:active` (0.95–0.98), `transition: transform 160ms var(--ease-out)`.
- Never animate from `scale(0)`; start at `scale(0.95)` + `opacity: 0`.
- Popovers are origin-aware (scale from the trigger). Modals stay centered.
- Tooltips: delay the first, then instant (no animation) for adjacent ones.
- Prefer CSS transitions to keyframes for rapidly triggered UI (toasts, toggles, cart badge).
- Use `@starting-style` for enter animations; fall back to a `data-mounted` attribute.
- Never `transition: all`; list exact properties.
- Blur (`filter: blur(2px)`, under 20px) can mask imperfect crossfades.
- Asymmetric timing: slow when the user is deciding (hold-to-confirm), fast when the system responds (exit/release ~200ms ease-out). Exits faster than enters.
- Stagger entering groups by 30–80ms; stagger is decorative and never blocks interaction.
- Match motion to mood: crisp, minimal bounce.

### 7.5 Reference snippets

```css
.btn { transition: transform 160ms var(--ease-out), background-color 160ms ease; }
.btn:active { transform: scale(0.97); }

.enter {
  opacity: 1; transform: translateY(0);
  transition: opacity 300ms var(--ease-out), transform 300ms var(--ease-out);
  @starting-style { opacity: 0; transform: translateY(8px); }
}

.popover {
  transform-origin: var(--radix-popover-content-transform-origin);
  transition: opacity 150ms var(--ease-out), transform 150ms var(--ease-out);
}
.popover[data-state="closed"], .popover[data-starting-style] { opacity: 0; transform: scale(0.95); }

.stagger > * { opacity: 0; transform: translateY(8px); animation: rise 300ms var(--ease-out) forwards; }
.stagger > *:nth-child(1) { animation-delay: 0ms; }
.stagger > *:nth-child(2) { animation-delay: 50ms; }
.stagger > *:nth-child(3) { animation-delay: 100ms; }
@keyframes rise { to { opacity: 1; transform: translateY(0); } }

@media (hover: hover) and (pointer: fine) {
  .card:hover { transform: translateY(-2px); box-shadow: var(--shadow-md); }
}

@media (prefers-reduced-motion: reduce) {
  .stagger > * { transform: none; }
  * { animation-duration: 0.01ms !important; }
}
```

---

## 8. `clip-path` Patterns

| Pattern | Marketplace use |
|---|---|
| Inset reveal on scroll (`inset(0 0 100% 0)` → `inset(0)`, via `useInView({ once: true, margin: "-100px" })`) | Portfolio images, "how it works" photos |
| Before/after comparison slider (clip the top image with `inset(0 X% 0 0)` driven by drag) | Alterations and repair listings, tailor portfolios |
| Tabs with seamless color transition (duplicate tab list styled active, clip to active tab, animate the clip) | Storefront tabs (Services / Portfolio / Reviews), category tabs |
| Hold-to-confirm (overlay `inset(0 100% 0 0)` → `inset(0)` over 2s linear on `:active`, 200ms ease-out release, `scale(0.97)`) | Cancel order, delete listing, request refund, confirm payout to a new bank account |

---

## 9. Component Specifications

Fewer options, better defaults, for every component.

- **Buttons:** primary / secondary / ghost / destructive; sm/md/lg (≥44px on mobile). States: hover (media-query gated), `:active` scale, focus-visible, disabled, loading (spinner swaps with label via blur crossfade, no width jump).
- **Inputs & forms:** visible labels, inline validation on blur, errors via `aria-describedby`, correct `inputmode`/`autocomplete`. Measurement inputs use a stepper + unit toggle with lossless conversion. Multi-step forms (checkout, tailor onboarding, listing creation) show progress, persist state, and slide steps ~200ms ease-out in the direction of travel.
- **Listing / tailor card:** photo-first, rating, price "from", turnaround, distance, verified badge. Hover lift only on hover-capable devices; press scale on touch. Heart/save button gives instant feedback (scale + fill) with an optimistic update.
- **Image gallery / lightbox:** opens from the thumbnail origin, swipe/arrow navigation, ESC closes; arrow-key navigation swaps instantly with no animation.
- **Search bar & filters:** autosuggest dropdown with instant keyboard navigation (no animation on arrow movement); mobile filter UI is a Vaul bottom drawer with "Show N results" sticky action; results update without full-page flash (skeletons, keep previous results visible with reduced opacity).
- **Cart / checkout:** cart badge updates with a quick scale pulse (transition, not keyframes); order summary drawer; payment step clearly states escrow protection.
- **Order status timeline:** vertical stepper; new events animate in via `@starting-style`; realtime updates never re-animate existing items.
- **Chat:** messages enter with a short fade/translate (opacity + 8px, ~150ms); no animation when loading history; image attachments open in the lightbox; scroll anchoring on new messages.
- **Quote card:** shows amount, turnaround, notes; Accept/Decline are distinct, with Accept leading to checkout; price changes highlight briefly (background fade, not movement).
- **Milestone card:** photo carousel, approve/comment actions, optimistic UI.
- **Dispute flow:** step form with evidence upload; calm tone; hold-to-confirm for final submission.
- **Toasts:** Sonner, mounted once, defaults kept; copy is human ("Quote sent to Amaka"). Pause on hidden tab; swipe to dismiss.
- **Modals:** Radix Dialog, centered origin, enter `scale(0.95)` + opacity 200ms, exit ~150ms; focus trap, ESC, scroll lock, focus return.
- **Drawers:** Vaul; `translateY(100%)` hidden state; `--ease-drawer`; 300–500ms; velocity-based dismiss (~0.11 px/ms threshold), damping/friction past boundaries, pointer capture, ignore extra touches after drag starts; write `transform` directly during drag (don't push per-frame CSS variables on parents).
- **Popovers / dropdowns / selects:** origin-aware, 125–200ms.
- **Tooltips:** 125ms ease-out, `scale(0.97)` + opacity; delay first, instant after.
- **Tabs:** clip-path color transition (Section 8).
- **Rating input:** stars with press scale; keyboard arrow navigation, no animation on keyboard changes.
- **Data tables (tailor/admin):** no row-enter animation on sort/filter, sticky headers, keyboard navigation, bulk actions; `⌘K` command palette with **no open/close animation**.
- **Charts (earnings, GMV):** no entry animation after first paint; data updates change values instantly.
- **Empty / loading / error states:** skeletons (subtle shimmer, reduced-motion safe), friendly empty states with a clear CTA, errors with retry.
- **Offline / slow network:** inline banner, queued actions, retry buttons; never a blank screen.

---

## 10. Performance Rules

- Animate only `transform` and `opacity` (plus sparing `clip-path`/`filter`). Never animate `width`, `height`, `margin`, `padding`.
- CSS for predetermined animations; JS/WAAPI for dynamic, interruptible ones. CSS runs off the main thread and stays smooth during page loads.
- If using Framer Motion for hardware acceleration, animate with a full `transform` string rather than `x`/`y`/`scale` shorthands.
- Use the Web Animations API (`element.animate`) for programmatic CSS-speed animation.
- Don't update CSS variables on a parent with many children every frame.
- Images: `next/image`, responsive `sizes`, AVIF/WebP, blur placeholders, reserved aspect ratios, lazy loading below the fold. Cap upload sizes and compress client-side before upload (important on mobile data).
- Server Components by default; dynamic import for lightbox, charts, maps, rich editors.
- Cache listing and storefront pages (ISR) with on-demand revalidation when tailors edit.
- Virtualize long lists (orders, messages).

---

## 11. Accessibility

- Honor `prefers-reduced-motion` (CSS and `useReducedMotion()`): fewer and gentler, not zero; keep opacity/color changes that aid comprehension, remove movement.
- Gate hover effects with `@media (hover: hover) and (pointer: fine)`.
- Semantic HTML, landmarks, skip link, visible focus rings.
- Contrast ≥ 4.5:1 text, ≥ 3:1 UI; status never conveyed by color alone.
- Meaningful `alt` text; the lightbox, carousels, and tabs are keyboard and screen-reader operable.
- Forms: labels, error summaries, focus to the first error.
- Dialogs and drawers: focus trap, `aria-modal`, ESC, focus return.
- Plain, simple language in all copy (readable for second-language English speakers).

---

## 12. Component-Building Principles (Sonner-style)

1. Developer experience first: minimal setup, no provider hell.
2. Good defaults beat options.
3. Handle edge cases invisibly: pause timers on hidden tabs, protect against double-submits (especially payments), idempotent actions, capture pointer events in drags.
4. Transitions over keyframes for dynamic UI.
5. Cohesion: easing, duration, typography, and copy share one voice.
6. Review animations the next day, in slow motion (2–5×) and frame-by-frame; test gestures on real devices, including low-end Android.

---

## 13. Security, Trust & Safety Requirements

- Server-side authorization on every query/mutation: customers see only their orders; tailors see only orders assigned to them; admin actions are audit-logged.
- KYC documents in a private bucket with short-lived signed URLs and access logging.
- Payment webhooks verified by signature; idempotent processing; reconciliation job comparing provider records to the ledger daily.
- Rate limit OTP, login, search, chat, and uploads; bot protection on sign-up.
- Fraud signals: multiple accounts per device/phone, refund abuse, off-platform payment solicitation, review manipulation.
- Content moderation for uploads (image checks) and reported messages.
- Clear terms for both sides: escrow rules, cancellation matrix, dispute process, prohibited conduct.

---

## 14. Build Order for the AI

1. Scaffold Next.js + TS + Tailwind; tokens (Section 6), fonts, dark mode, layout shell, `<Toaster />`.
2. Build the UI kit (Section 9) and verify each component against the motion rules.
3. Prisma schema, migrations, seed data (categories, sample tailors, listings, portfolio).
4. Auth, roles, role switching, protected routes, RBAC helpers.
5. Tailor onboarding + KYC + admin verification queue.
6. Listings CRUD (tailor) and public storefront + listing pages.
7. Search, filters, categories, nearby sorting, favorites.
8. Measurements profiles and checkout (cart per tailor, fulfilment, address).
9. Payment provider interface + Paystack, webhook handling, escrow ledger.
10. Order lifecycle: request/quote/accept, status pipeline, event log, milestones, delivery confirmation, auto-release job.
11. Chat (realtime) + notifications (in-app, email, SMS/push).
12. Reviews and performance scoring.
13. Payouts, earnings dashboard, statements.
14. Disputes and refunds with admin console.
15. Admin dashboard: GMV, moderation, fees, coupons, audit log, CSV exports.
16. SEO, performance, accessibility, and motion audit (Section 15); Playwright tests for the full order-to-payout path.
17. Deploy, configure env vars, webhooks, domains, monitoring (Sentry, uptime), backups.

**Phase 2 backlog (keep schema ready, don't build yet):** job board with tailor bidding, courier API integration, fabric marketplace, subscriptions for tailors, in-app video consultations, loyalty points, multi-language UI.

---

## 15. Review Checklist (the AI must run this before declaring done)

When reviewing UI code, output findings as a **markdown table with Before / After / Why columns**, one row per issue.

| Check | Fix |
|---|---|
| `transition: all` | List exact properties |
| `scale(0)` entrance | `scale(0.95)` + `opacity: 0` |
| `ease-in` on a UI element | `ease-out` or the custom curves |
| Popover with `transform-origin: center` | Trigger-aware origin (modals stay centered) |
| Animation on a keyboard-driven action | Remove it |
| UI animation > 300ms | Reduce to 150–250ms |
| Hover effect without media query | Wrap in `(hover: hover) and (pointer: fine)` |
| Keyframes on a rapidly triggered element | Use transitions |
| Framer `x`/`y` under load | Full `transform` string or CSS |
| Same enter and exit speed | Make exit faster |
| Items all appear at once | Stagger 30–80ms |
| Pressable element without `:active` feedback | Add `scale(0.97)` |
| Animating layout properties | Use `transform`/`opacity` |
| Missing reduced-motion handling | Add it |
| Heavy blur (> 20px) | Reduce |
| Payment/escrow action without idempotency or webhook confirmation | Fix before shipping |

---

## 16. Acceptance Criteria

- A customer can go from the homepage to a paid order in **≤ 5 steps** on a mid-range phone over 4G, in about two minutes.
- A tailor can complete onboarding, publish a listing, accept an order, post milestones, deliver, and receive a payout end to end.
- Funds are never released to a tailor before completion or admin ruling; the ledger always balances; payment state changes only via verified webhooks.
- Every order status change appears in the timeline and notifies the other party.
- Disputes freeze escrow and can be resolved by admin with full/partial refund or release.
- Search returns relevant, verified, active tailors, with working filters and distance sorting.
- Admin can verify a tailor, resolve a dispute, and reconcile payouts without touching the database.
- Lighthouse ≥ 90 (mobile) on public pages; WCAG 2.2 AA on core flows.
- All motion complies with Section 7: no `transition: all`, no `scale(0)`, no `ease-in` in the codebase; `prefers-reduced-motion` verified.
- Keyboard-only walkthrough of search, checkout, and the tailor order flow works.

---

## 17. Instructions to the AI Builder

- Proceed using the assumptions in Section 0 and record them in the README; ask only when a decision changes payments, escrow, or the data model.
- Keep money in integer minor units; never use floats for currency.
- Build the escrow ledger and webhook handling carefully and test them most heavily.
- Keep components small and typed; no dead code; add dependencies only when they pay for themselves.
- Commit in small steps following Section 14 and log deviations in `DECISIONS.md`.
- After each major section, self-review against Sections 7, 10, 11, 13, and 15.

---

*Motion and component principles in Sections 7–12 are distilled from Emil Kowalski's design-engineering guidance (Sonner, Vaul, animations.dev).*
