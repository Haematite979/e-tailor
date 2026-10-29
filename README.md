# E-Tailor — Marketplace for Custom Tailoring

A two-sided marketplace, "Jumia for tailoring": customers browse verified
tailors, place jobs (custom garments or alterations), pay into escrow, and
track orders to delivery. Tailors list services, accept jobs, and get paid
out minus a platform commission. Admins verify tailors, hold funds, and
resolve disputes.

Built against the **E-Tailoring Build Spec** (`upload/E-Tailoring-Build-Spec.md`).
Non-trivial choices are logged in [`DECISIONS.md`](./DECISIONS.md).

## Assumptions (from spec Section 0)

- Mobile-first market similar to Jumia's: mid-range phones, slow networks,
  WhatsApp-heavy communication.
- Default payments: **Paystack** (cards, bank transfer, USSD), with
  Flutterwave/Stripe swappable behind a provider interface.
- Default currency **NGN**, configurable. All money is stored as **integer
  minor units (kobo)** with explicit currency — never floats.
- Platform holds customer money in **escrow**; released after customer
  confirmation or the auto-release window (default 72h after delivery).
- Commission is a configurable percentage (default 10%), taken on release.
- Fulfilment v1: drop-off/pick-up and tailor-arranged delivery. Courier API
  is phase 2.
- Tailors are individuals or small shops; one storefront page each.
- **Hosting: Supabase PostgreSQL is the production database** (D-106,
  runbook `deploy/SUPABASE.md`), reached through the session-pooler URL;
  the app runs on a persistent-disk host (Render Blueprint per
  `render.yaml`, or the VM path in `deploy/OPERATIONS.md`) via the
  standalone build. SQLite remains the dev/demo default (`file:` URL) and
  the documented VM-first shape — the Postgres schema is derived from it
  (`bun run pg:schema`, drift-guarded by `bun run pg:check`). Not classic
  serverless — uploads need a persistent filesystem.

## Stack

Next.js 16 (App Router, Server Components by default) · TypeScript ·
Tailwind CSS 4 with CSS-variable design tokens · Radix UI primitives ·
Vaul drawers · Sonner toasts · Framer Motion available for springs/gestures
(not needed yet) · Prisma + SQLite (dev) / PostgreSQL (prod).

## Getting started

```bash
bun install
bun run db:push     # sync the Prisma schema to the local database
bun run db:seed     # categories, tailors, listings, portfolio, coupon
bun run dev         # http://localhost:3000
bun run lint        # ESLint
```

Seed data includes 8 categories, 6 users (admin, 4 tailors — one
PENDING_REVIEW for the admin queue — and 1 customer who is also a DRAFT
tailor to demo the role switcher), 3 ACTIVE verified tailors, 7 listings
with packages/add-ons, 9 portfolio items, measurement profiles, an address,
and a `WELCOME10` coupon. **Every seeded user can sign in by phone OTP.**

## Project structure

```
src/
  app/
    account/              # customer area (RBAC: signed-in)
    admin/                # admin console (RBAC: ADMIN)
    studio/
      (dashboard)/        # tailor dashboard (RBAC: TAILOR) + live counters
      onboarding/         # become-a-tailor wizard (any signed-in user)
      listings/           # service manager + new/[id]/edit wizard
      orders/             # order board + [id] tailor workspace (Step 10)
      messages/           # tailor-side inbox + threads (Step 11)
    tailors/[slug]/       # public storefront (ISR, JSON-LD, tabs)
    services/[slug]/      # public service page (ISR, JSON-LD, order panel)
    cart/                 # per-tailor cart groups (cookie-backed, D-036)
    checkout/             # measurements → delivery → review wizard
    signin/               # 2-step phone-OTP form
    after-signin/         # role-aware post-login bounce
    messages/             # customer-side inbox + threads (Step 11)
    studio/reviews/       # tailor reviews + metrics + replies (Step 12)
    studio/earnings/      # balances, payout requests, history, monthly
                          # statements + CSV (Step 13)
    account/orders/       # order list + [id]: confirmation, pay-into-escrow,
                          # quote/fitting/delivery cards, receipts, timeline,
                          # embedded order chat (Step 11)
    account/measurements/ # measurement profile manager
    account/addresses/    # address book (map pin)
    account/settings/     # notification preferences (Step 11)
    actions/              # server actions: auth, onboarding, admin-kyc,
                          # listings, cart, measurements, addresses, orders,
                          # payments, order-tailor, order-customer, chat,
                          # notifications
    api/auth/             # NextAuth handler + OTP request endpoint
    api/events/           # per-session SSE stream (Step 11 realtime)
    api/files/review/     # public review photos (Step 12)
    api/uploads/          # multipart upload (portfolio | listing | kyc |
                          # milestone — tailor-only | chat)
    api/files/            # public assets + signed private KYC/milestone/
                          # chat reads
    api/geocode/          # Nominatim proxy (rate-limited, cached)
    api/webhooks/paystack/  # signature-verified, idempotent payment webhook
    api/cron/order-sweeps/  # guarded sweeps: due-soon reminders,
                          # auto-release, SLA expiry (Steps 10–11)
    api/cron/payout-sweep/  # guarded payout sweeps: weekly auto-payout,
                          # failed-transfer retry, crash-stuck recovery (13)
    api/webhooks/payouts/   # signature-verified, idempotent payout
                          # transfer webhook (Step 13)
    dev/pay/              # DEV-ONLY payment simulator (404s with real keys)
    dev/payout/           # DEV-ONLY payout simulator — posts signed
                          # transfer webhooks to the real endpoint (13)
  components/
    auth/signin-form.tsx  # phone → code steps, dev-code display
    header/               # account menu (role switcher) + mobile drawer
                          # + cart badge (transform-transition pulse)
    onboarding/           # wizard, map picker, upload slots
    listings/             # manager, listing wizard, public card, order panel
    cart/                 # qty stepper + remove controls
    checkout/             # 3-step checkout wizard
    account/              # measurement profiles, address book, address form
    storefront/           # gallery, lightbox (FLIP), before/after slider
    admin/                # KYC review panel
    demo/                 # UI kit verification playground (Step 2)
    ui/                   # the kit: button, input, field, dialog, drawer,
                          # popover, tooltip, tabs, card, skeleton, sonner…
    orders/pay-escrow-button.tsx  # pay CTA (double-submit guard)
    hold-confirm-button.tsx  # 2s clip-path hold-to-confirm (Section 8)
    site-header.tsx       # session-aware marketplace header (server)
    site-footer.tsx       # footer with escrow trust line
    tailor-card.tsx       # photo-first tailor card
    save-button.tsx       # optimistic favourite (transition pulse)
  lib/
    auth.ts               # NextAuth options (Credentials: phone-otp, JWT)
    rbac.ts               # getCurrentUser/requireUser/guardRole — DB-backed
    otp.ts                # hashed codes, expiry, attempts, atomic consume
    phone.ts              # NG phone normalization (client-safe)
    payments.ts           # PaymentProvider (Paystack | dev sim), commission
    ledger.ts             # append-only double-entry escrow journals
    sms.ts                # SmsProvider interface: dev + Termii
    rate-limit.ts         # in-memory fixed-window limiter
    db.ts                 # Prisma client singleton
    format.ts             # money (integer minor units → display), ratings
    cart.ts / cart-shared.ts  # cookie cart domain (server) + client-safe consts
    measurements.ts       # canonical-cm unit conversion (D-037)
    order-status.ts       # status labels + badge tones
    listings.ts           # public storefront/service queries (cacheable)
    catalog.ts            # measurement-field labels, fulfilment options
    slug.ts               # slugify + unique-suffix helpers
    storage.ts            # local-FS provider, magic bytes, signed KYC URLs
    serve-file.ts         # shared public-asset responder
    queries.ts            # homepage data (ACTIVE tailors, categories)
    types.ts              # TS unions for sketch-typed string fields
  proxy.ts                # Next 16 middleware: coarse auth gate
prisma/
  schema.prisma           # Section 4 model (see DECISIONS.md D-002/D-003)
  seed.ts                 # seed script
scripts/
  gen-portfolio-placeholders.ts  # fabric-textured SVG placeholders
```

## Authentication (Step 4)

- **Phone OTP** (no passwords): enter a Nigerian mobile number
  (`0801 234 5678`), receive a 6-digit code, verify. New numbers create a
  CUSTOMER account automatically; every sign-up lands in `AuditLog`.
- **Dev mode** (`OTP_DEV_MODE=true`, default when no `SMS_PROVIDER` is set):
  the code is displayed on-screen (clearly marked) and logged server-side
  instead of being texted. Production: set `SMS_PROVIDER=termii` +
  `TERMII_API_KEY` (+ optional `TERMII_SENDER_ID`).
- **Demo accounts** (phones): `0800000001` admin · `0800000002` Amaka
  (tailor) · `08012345678` Ngozi (customer + tailor → role switcher).
- **Sessions**: NextAuth JWT — the token carries identity only; roles are
  re-read from the DB on every guarded render (`src/lib/rbac.ts`).
- **Protected areas**: `/account` (any user), `/studio` (TAILOR role;
  non-tailors are pointed to onboarding), `/admin` (ADMIN role). The
  `proxy.ts` gate bounces tokenless visitors to `/signin?callbackUrl=…`;
  the layouts enforce roles.
- **Rate limits**: 1 code/phone/60s, 5/phone/hour, 10/IP/hour, 5 wrong
  code attempts per code (then request a new one).
- **Role switch** (spec 3.1): users with multiple roles get a
  "Viewing as…" switcher in the header menu; the choice persists and
  drives the post-sign-in landing.

## Tailor onboarding + KYC (Step 5)

- **Six-step wizard** at `/studio/onboarding` (any signed-in user):
  shop identity → location & working hours → portfolio (min 5 photos) →
  ID verification → payout bank → review & Tailor Agreement. Every step
  saves server-side, so the wizard resumes exactly where it stopped;
  uploads persist the moment they land (refresh-safe).
- **Status flow**: `DRAFT → PENDING_REVIEW → ACTIVE` (or `REJECTED`,
  with a reason code the tailor sees and a resubmit path). Only ACTIVE
  tailors are public; the Verified badge appears only after KYC
  approval (spec 3.8).
- **Files**: uploads land in `UPLOAD_DIR` (default `uploads/`, set
  `/data/uploads` on a server) via `POST /api/uploads` — session-gated,
  rate-limited, size-capped, magic-byte sniffed. Portfolio photos serve
  publicly at `/api/files/portfolio/…`; KYC documents are private:
  `/api/files/kyc/…?exp&sig` requires an ADMIN session **and** a valid
  10-minute HMAC signature, and every view writes an audit row
  (spec 13).
- **Maps**: Leaflet + OpenStreetMap (keyless). Address search runs
  through our rate-limited `/api/geocode` proxy (Nominatim, cached);
  dropping the pin by click/drag always works.
- **Bank details**: NUBAN-validated, stored as bank code + last 4 only;
  the payment-provider recipient is created in Step 9.
- **Admin queue** at `/admin/kyc`: pending applications oldest-first,
  side-by-side ID/selfie review, approve (→ ACTIVE + Verified) or
  reject with a reason code + note. Both rulings are audit-logged.
  `/admin/disputes` (Step 14): live case counts on the tabs,
  ledger-truth escrow per row, full case pages with the evidence thread
  and the four-outcome ruling panel. Step 15 completes the console
  suite behind one nav rail — see "Admin platform layer (Step 15)".
- **Demo flow**: sign in as Ngozi → complete the wizard → sign in as
  Admin → review & approve → Ngozi's studio is live. Tunde
  (`0800000005`) starts PENDING_REVIEW in the queue.

## Listings & public storefronts (Step 6)

- **Studio manager** at `/studio/listings`: every service with cover,
  from-price, status, live/pause switch, edit + public view links, and
  hold-to-confirm delete (2s clip-path fill, instant on keyboard —
  Section 8). Deletion is blocked for services with orders attached
  (pause instead).
- **Four-step wizard** (`/studio/listings/new`, `[id]/edit`): basics
  (title, category within the studio's categories, description, price,
  turnaround, revisions) → photos (up to 8, cover first, reorder) →
  packages & add-ons → fulfilment + publish. Drafts persist per step and
  resume after refresh; the URL moves to the edit route on first save.
- **Lifecycle (D-028)**: step 1 creates an inactive draft; publishing
  requires ≥1 photo and ≥1 fulfilment method; a service is public only
  when `listing.active && studio ACTIVE`.
- **Storefronts** at `/tailors/[slug]`: header (badges, rating, response
  time, location), Services / Portfolio / Reviews tabs (clip-path
  transition), portfolio grid with **before/after comparison sliders**
  (drag + keyboard `role="slider"`), JSON-LD `LocalBusiness` +
  `AggregateRating`, ISR with on-demand revalidation from studio
  actions.
- **Service pages** at `/services/[slug]`: photo gallery with
  **origin-aware lightbox** (FLIP transform from the clicked thumbnail
  via WAAPI, instant arrow-key swaps, swipe, ESC), packages/add-ons
  order panel with integer-kobo totals, category-driven measurement
  requirements, escrow trust copy, mobile sticky order bar, tailor
  mini-card, `Service` JSON-LD.
- **Order CTA today (D-030)**: anonymous users bounce to
  `/signin?callbackUrl=…`; signed-in users get the escrow explainer
  dialog. Checkout (measurements → payment) is Step 8 and will replace
  it.
- **Demo flow**: browse `/tailors/amaka-stitches` → pick a service →
  choose a package + add-ons → sign in as Amaka (`0800000002`) →
  `/studio/listings` → create/pause/delete a service and watch the
  public pages update.

## Discovery: search, filters, categories, nearby, favourites (Step 7)

- **Search engine** (`src/lib/search.ts`): ACTIVE tailors + live listings
  in one query, scored in JS on the SQLite target (D-032). Queries of
  ≤ 4 characters match by substring (the documented LIKE baseline);
  ≥ 5 characters get trigram typo tolerance ("ankra" → ankara results).
  Field weights rank name > service > category > bio but never push a
  weak match over the threshold; the relevance sort blends text, rating,
  on-time rate, response time, recency and distance (spec 5). Filters:
  category, price range, rating, distance, turnaround, verified,
  availability. Sorts: relevance / rating / price / nearest / fastest
  (haversine distance from a "near" point).
- **`/search`**: fully URL-driven (shareable), sticky filter sidebar on
  desktop and a Vaul bottom drawer on mobile whose sticky action shows a
  live count ("Show 1 result") from `/api/search/preview-count`. Results
  update through `startTransition` — the previous grid dims to 50%
  instead of flashing (spec 11). Result cards show distance, trust badges
  (Verified / Top rated / Fast responder / New) and the matched services
  that survived the filters; "Show more" grows `?show=` (D-034).
- **Autosuggest**: `/api/search/suggest` (rate-limited 30/min/IP) feeds
  the hero and search bars — tailors, services and categories with
  instant arrow-key navigation (dropdown fades in 150ms ease-out; the
  active row is an instant background swap, never animated).
- **Nearby**: "Use my location" (browser geolocation) or a manual area
  picker backed by the Nominatim proxy, then ≤ 5/10/25/50 km chips and
  nearest-first sorting.
- **`/categories/[slug]`**: ISR browse pages with breadcrumbs, the
  platform's measurement-field list for the category ("What we'll
  measure") and the same cards; unknown slugs 404.
- **Favourites** (D-031/D-033): `Favorite` rows toggled by a server
  action (session + public-visibility checked); `SaveButton` gives the
  optimistic scale-pulse + fill, anonymous visitors get the sign-in
  bounce with a callback URL, cached pages self-hydrate from
  `/api/favorites`. `/account/saved` lists both tailors and services
  with removal wired.
- **Recently viewed** (D-035): localStorage-only (max 8), recorded on
  storefront/service pages, rendered as a homepage strip after mount.
- **Demo flow**: `/` → type "ank" (suggestions) → Enter → Amaka only;
  typo "ankra" still finds her → area-search "Yaba" → ≤ 5 km keeps Eze
  → heart a card anonymously → sign-in bounce → sign in as Ngozi
  (`08012345678`) → save a tailor + a service → `/account/saved` →
  remove them → home shows "Recently viewed".

## Measurements, cart & checkout (Step 8)

- **Cart** (D-036): cookie-backed, per-tailor by grouping at read time.
  The cookie stores references only (listing/package/add-on ids, qty,
  fabric source, notes) — every render of `/cart`, `/checkout` and
  `placeOrderAction` re-prices from live rows, so a tampered cookie can
  never invent a price. Anonymous carts survive sign-in (spec 3.1);
  the header badge counts cookie items and pulses via a transform
  transition (no keyframes, spec 9). `src/lib/cart-shared.ts` holds the
  client-safe constants so browser bundles never pull `next/headers`.
- **`/cart`**: tailor-grouped cards with rating/verified badges, qty
  steppers (44px, tabular numerals — numbers never animate), removable
  notes/fabric/add-on chips, per-group subtotal and checkout CTA.
  Paused or deleted services grey out with a reason and drop out of
  the totals; their group's checkout hides until cleared.
- **Measurement profiles** (`/account/measurements`, D-037): canonical
  cm storage with a display-only cm/in toggle (round-trips are
  lossless because the canonical value is never overwritten by a
  converted display value), per-field steppers + hints, versioned
  edits, hold-to-confirm delete, and an illustrated how-to-measure
  guide. `age` is a text-kind field so Kids orders never hit the
  20–300 cm length validation.
- **Address book** (`/account/addresses`): CRUD with the keyless map
  picker (D-024), exclusive default (transactional), hold-to-confirm
  delete; orders keep working after deletion (FK is SetNull).
- **`/checkout?tailor=`** (session-gated, anonymous → sign-in bounce
  with callback URL): three steps sliding 200ms ease-out in the
  direction of travel — measurements (profile prefill or fresh, save-as
  -profile option, unit toggle), fulfilment (methods offered by EVERY
  item in the cart — DROPOFF/PICKUP show the workshop, TAILOR_DELIVERY
  picks from the address book or adds one inline), review + place.
  Progress persists in sessionStorage; the server re-validates
  everything at placement.
- **Order placement** (`placeOrderAction`): re-prices the cart inside
  the action, validates the measurement union (length 20–300 cm, text
  ≤ 200 chars), freezes `measurementSnapshot` + `addonsSnapshot`
  (D-038) into the rows, creates the Order (REQUESTED) + items + first
  OrderEvent + audit entry in one transaction, then removes that
  tailor's lines from the cart cookie. Order numbers: `ET-` + base36
  timestamp with collision retry. Delivery fee is ₦0 with the tailor
  confirming at acceptance (D-039); payment itself is Step 9 (spec
  3.6: pay at acceptance).
- **`/account/orders`** (+ `[id]`): customer order list and the
  placement confirmation — status badge, frozen measurements,
  fulfilment + address, totals, event timeline, and the escrow
  "what happens next" explainer.
- **Demo flow**: open a service → pick Premium + Rush fee → "Add to
  cart" → badge pulses → `/cart` → add another tailor's service (two
  groups) → "Checkout with …" → sign in as Ngozi (`08012345678`) →
  measurements prefilled from "Me" → toggle cm/in (lossless) →
  Tailor delivers → pick address → review → Place order → confirmation
  with the order number and timeline.

## Payments & escrow (Step 9)

- **Provider interface** (D-041): `src/lib/payments.ts` —
  `PaymentProvider` with `initializePayment` / `verifyPayment`.
  `PAYSTACK_SECRET_KEY` set → real Paystack (hosted checkout,
  cards/bank transfer/USSD); unset → `DevPaymentProvider`, a
  clearly-labelled `/dev/pay` simulator that signs a Paystack-shaped
  webhook SERVER-side and POSTs it to the real endpoint, so the whole
  signature-verify → idempotency → ledger path runs locally. The sim
  404s once keys exist. References are `ETP-<base36>-<rand>`, unique
  on `Payment.providerRef` (the idempotency key, spec 3.6).
- **Webhook** (`POST /api/webhooks/paystack`): HMAC-SHA512 of the raw
  body vs `x-paystack-signature`, timing-safe; 401 with zero state
  change on a forged signature. `charge.success` for an unknown
  reference is acknowledged with no state created; amount mismatches
  are audit-flagged with no posting; `charge.failed` marks the payment
  FAILED without touching the order.
- **Idempotency is two-level** (D-044): the PENDING → SUCCESS flip is
  a conditional `updateMany` inside one transaction (a concurrent
  duplicate replay no-ops), then an order-level guard checks for a
  prior SUCCESS deposit — a second deposit (customer completed two
  checkouts) is recorded + flagged for refund but NEVER double-posts
  the journal or rewinds the order. Success commits Payment → SUCCESS,
  the ledger journal, Order → PAID_ESCROW, an OrderEvent and an audit
  row in ONE transaction.
- **Escrow ledger** (D-042, `src/lib/ledger.ts`): append-only
  double-entry. Deposit: DR CASH / CR ESCROW. Release: DR ESCROW /
  CR PLATFORM_FEE + CR TAILOR_AVAILABLE (fee frozen onto
  `Order.platformFeeMinor` at release). Refund: DR ESCROW / CR CASH.
  `postJournal` rejects unbalanced, two-sided, zero or non-integer
  lines before any insert; rows are only ever created (corrections =
  reversing entries, spec 3.6). Read helpers (`orderEscrowHeldMinor`,
  `accountBalanceMinor`, `ledgerBalances`) are the reconciliation
  primitives the deploy step's daily job will reuse.
- **Commission** (D-045, approved 1A): `DEFAULT_COMMISSION_BPS` env
  (default 1000 = 10%) with per-tailor `commissionBps` overrides,
  capped 0–5000 bps.
- **Order page**: a Payment card with the Pay-into-escrow CTA while
  the order is payable (**ACCEPTED only since Step 10**, D-043 — the
  tailor confirms the job and the delivery fee before any money
  moves; REQUESTED/QUOTED show "waiting for the tailor" copy), a
  payments list (reference, amount, status —
  Started/Failed/Paid), and a post-payment banner that only renders
  when a SUCCESS deposit actually exists (webhook = source of truth,
  not the redirect param). The action re-reads amount + ownership and
  rate-limits per user; the button carries the double-submit guard.
- **Bank list** (`scripts/verify-banks.ts`): compares Step 5's static
  NG bank list against Paystack's live `/bank` endpoint once a secret
  key is set — codes must match for Step 13's transfer recipients.
- **Verification** (`scripts/check-payments.ts`, 36 checks): forged
  signature → 401; unknown reference → no-op; tampered amount →
  flagged, no posting; happy path journals correctly; duplicate replay
  stays one journal; double deposit flagged without double-posting;
  provider failure marks FAILED; library invariants (unbalanced
  journals throw, release/refund balance, global DR == CR). Browser
  E2E: place → pay → sim failure → still REQUESTED with Failed
  receipt → pay again → sim success → PAID_ESCROW + banner + timeline
  + balanced ledger in the DB; mobile 390px, dark mode, keyboard nav,
  zero console errors.
- **Demo flow**: sign in as Ngozi (`08012345678`) → order Amaka's
  Ankara midi dress → "Pay into escrow" → the dev simulator page →
  "Simulate failure" → back on the order: still Requested, receipt
  says Failed, Pay button returns → pay again → "Pay (simulate
  success)" → order shows "Paid — in escrow", the payment receipt and
  the timeline event. With real Paystack keys in `.env` the same
  clicks go to Paystack's hosted checkout instead.

## Order lifecycle (Step 10)

- **State machine** (`src/lib/order-flow.ts`): the transition table is
  the single source of truth for which status may follow which
  (REQUESTED → QUOTED/ACCEPTED/CANCELLED → … → DELIVERED → COMPLETED,
  with DISPUTED edges reserved for Step 14). Every flip everywhere —
  actions, webhook, cron sweeps — goes through a CONDITIONAL
  `updateMany` keyed on the expected current status: concurrent calls
  race safely, the loser matches zero rows and no-ops. Two
  orchestrators are the ONLY escrow exits this step:
  `completeOrderAndRelease` (flip + fee freeze + release journal +
  event, one transaction) and `refundPaidOrder` (flip + full-refund
  journal computed from ACTUAL escrow held, never the order row).
- **Accept / decline / counter-offer** (tailor): accepting a REQUEST
  takes an optional delivery fee (₦0–50k, only while unpaid — D-046)
  and a due date, then asks the customer to pay. A counter-offer
  (fee + turnaround + note) moves the order to QUOTED and waits on
  the customer; declining cancels. Capacity is enforced at accept:
  active jobs ≥ `maxConcurrentJobs` blocks acceptance (spec 3.2).
- **Pay gate tightened** (D-043, as approved in the Step 9 review):
  the action, the webhook and the order page all gate escrow funding
  on ACCEPTED. A late charge on anything else falls through to the
  duplicate-deposit guard — recorded, flagged, never posted.
- **Milestones** (D-050): tailors post title + note + up to 6 photos
  (`milestone` upload kind, tailor-only, magic-byte sniffed). Photos
  serve through `/api/files/milestone/[name]` with 30-min HMAC signed
  URLs minted only after order-membership checks — the KYC pattern
  with its own signing domain. Both sides see the photos in the
  order pages.
- **Fitting rounds** (D-050): tailor invites (IN_PROGRESS →
  READY_FOR_FITTING); the customer approves (→ IN_PROGRESS) or
  requests adjustments (→ ADJUSTMENTS, note in the timeline).
  Included rounds = MAX(`revisionsIncluded`) across the order's
  listings; used rounds count from ADJUSTMENTS events; the guard
  blocks extra rounds with a clear error (agree extras with the
  tailor, or dispute). The tailor can finish from IN_PROGRESS,
  ADJUSTMENTS or straight past a silent fitting.
- **Delivery + confirmation** (D-048): READY_FOR_DELIVERY → DELIVERED
  sets `autoReleaseAt` (env `AUTORELEASE_HOURS`, default 72h).
  TAILOR_DELIVERY hand-overs require the customer's 6-digit code — a
  stateless per-order HMAC (zero schema, re-derived both sides,
  timing-safe compare); DROPOFF/PICKUP mark delivered directly. The
  customer confirms receipt ("Received, looks good") → COMPLETED +
  `postEscrowRelease` — the first production caller of the release
  journal. Fee = bps × SUBTOTAL (spec Section 5); the tailor's credit
  = total − fee.
- **Cancellation matrix** (D-047): unpaid REQUESTED/QUOTED/ACCEPTED →
  CANCELLED (either side, reason recorded); PAID_ESCROW → REFUNDED
  with a full escrow refund journal; IN_PROGRESS+ → dispute path
  (Step 14). The provider-side refund transfer lands with Step 14.
- **Cron sweeps** (D-049): `POST /api/cron/order-sweeps` (Bearer
  `CRON_SECRET`, timing-safe; 401 without it) auto-releases DELIVERED
  orders past their window and expires REQUESTED/QUOTED orders past
  `ORDER_SLA_HOURS` (default 24h) with an honest "nothing was
  charged" event. Per-order transactions; audits run as a system
  service user (FK-honest). Dev/cron runner: `bun scripts/run-sweeps.ts`
  (optionally `orders` or `payout` only).
- **Studio order board + workspace**: `/studio/orders` (filter chips
  with live counts + table, D-048-adjacent kanban deferred) and
  `/studio/orders/[id]` (respond panel, pipeline buttons, milestone
  composer, hand-over with code entry, the frozen job details, the
  event timeline). The studio overview now shows live "requests
  waiting / jobs in progress" counters that link into the board.
- **Customer order page**: status-gated cards for each stage —
  waiting-for-tailor, counter-offer (accept/keep original), payment,
  fitting response, delivery confirmation with the hand-over code,
  progress photos, receipts, cancel — so only the legal next move
  ever renders.
- **Verification** (`scripts/check-order-flow.ts`, 59 checks):
  transition legality + terminality; code format/determinism/timing-
  safe verify; release no-ops on wrong source, freezes the fee,
  posts a balanced 3-line journal, zeroes escrow, idempotent re-run,
  per-tailor override; refund journals and idempotency; `from`
  guard; cron 401s (no/wrong secret) and both sweeps only touching
  eligible orders; global DR == CR after every group; conditional
  flips match zero rows on stale status. Browser E2E (two parallel
  sessions — Ngozi customer, Amaka tailor): place → accept with fee
  → pay (₦20,500 = subtotal + fee) → start → milestone photos both
  sides → fitting → adjustments → revision-guard blocks round 2 →
  approve → finish → wrong code rejected → code hand-over → confirm
  → COMPLETED with the exact release journal (fee ₦1,850 on the
  ₦18,500 subtotal, tailor ₦18,650); plus unpaid cancel, paid cancel
  with refund journal, cross-tailor 404, dark mode, mobile 390px,
  no h-scroll. Screenshots `scripts/verify-50…66`.
- **Demo flow**: sign in as Amaka (`0800000002`) → Orders → accept
  Ngozi's request with a fee → as Ngozi (`08012345678`) pay into
  escrow → back as Amaka: start work, post a milestone, invite to a
  fitting → as Ngozi: approve or request changes → Amaka finishes,
  enters Ngozi's 6-digit hand-over code → Ngozi confirms receipt →
  completed and released. Run `bun scripts/run-sweeps.ts` to see the
  auto-release/SLA sweeps (fixtures in `check-order-flow.ts` cover
  the backdated cases).

## Chat & notifications (Step 11)

- **Realtime** (D-051): an in-process event bus (`src/lib/events.ts`,
  channel = userId) + one SSE stream per signed-in session
  (`GET /api/events`, 25s heartbeat, auto-reconnect + refetch
  catch-up — no replay buffer). One EventSource per tab shared by
  every consumer (header badges, open panel) via `src/lib/live-client.ts`.
  Typing indicators are pure SSE (3s throttled pings, 4s expiry,
  never persisted). Single-instance by design; Redis pub/sub is a
  one-file swap for multi-instance.
- **Chat surfaces** (D-052): `/messages` + `/messages/[id]` (customer)
  and `/studio/messages` + `/studio/messages/[id]` (tailor) with
  shared components; a compact ChatPanel embedded on BOTH order
  detail pages; "Message {tailor}" on listing pages starts a
  pre-order inquiry. Order chats are created lazily ("Start the order
  chat") and are unique-keyed on `Conversation.orderId`; every chat
  query requires structural membership (customer OR tailor of the
  thread).
- **Panel behaviour** (spec Section 9 "Chat"): live messages enter
  with a 150ms fade/translate — history NEVER animates (live-row
  tracking, not a class on server-rendered rows); scroll anchoring
  with a "New messages ↓" pill; optimistic sends deduped against the
  SSE echo; read receipts as single/double ticks; "Load older" pages
  50 at a time with viewport anchoring; image attachments upload via
  `/api/uploads` (`chat` kind, images only, 8MB) and serve through
  30-min HMAC signed URLs (`chat-url-signing:v1`) that open in the
  shared lightbox.
- **Off-platform guardrails** (D-054, spec 3.7): NG + international
  phone numbers, emails and http/www links are detected on send in
  PRE-PAYMENT conversations only (inquiries always; order chats until
  PAID_ESCROW). The message still sends; the sender sees a calm
  non-accusatory banner; an AuditLog row (`chat.leakage_suspected`)
  feeds the Step 15 fraud pass.
- **Notifications** (D-053, spec 3.11): a typed event catalog
  (`src/lib/notify.ts`) + `notifyOrderEvent()` — one line wired into
  every Step 10 action, the payment webhook and the sweeps, so every
  status change notifies the counterparty (system sweeps → both).
  Channels: in-app bell rows (always on — core UX) + live SSE push +
  email/SMS fallback gated by `User.notificationPrefs` (2 channels ×
  orders/messages/money; defaults: email orders+money, SMS off).
  Email runs on the SMS provider pattern (dev logger now,
  `EMAIL_PROVIDER=resend` + `RESEND_API_KEY` later). `message.received`
  writes no bell row — the live Messages badge is the in-app signal.
- **Due-date reminders** joined the cron route as sweep #0: paid
  in-work orders due within 24h notify both parties, deduped per
  order per day via a scan of yesterday's `order.due_soon` rows.
- **Header**: Messages icon + notification bell with server-rendered
  counts that stay live over SSE; the bell popover lists the ten most
  recent notifications with mark-all-read. Below `sm` the theme toggle
  and cart badge move into the mobile drawer so the header (now two
  icon groups richer) still fits 390px with 44px targets.
- **Verification** (`scripts/check-chat.ts`, 65 checks): leakage
  battery (hits + false-negative set + pre-payment scoping); bus
  pub/sub/unsubscribe/unknown-recipient/throwing-listener; prefs
  defaults + merges; signed-URL validity/expiry/tamper/traversal;
  unauthenticated HTTP probes (SSE 401, uploads 401, chat files 403 ×
  signature/session); orderId-unique idempotency, read-receipt
  conditional semantics, scoped unread counts, Json round-trip;
  notifyUser rows + skipInApp, counterparty resolution, role-aware
  hrefs; sweeps due-soon dedupe + SLA/expiry notifications; ledger
  balance after cleanup. Two-session browser E2E (Ngozi customer,
  Amaka tailor): inquiry from a listing → live badge tick on the
  tailor's idle tab → thread open clears the badge via the read echo
  → double-tick on the customer's side → typing indicator → live
  reply → leakage nudge (message still sends, audit row written) →
  photo attachment round-trip with lightbox → order-chat embed on
  both order pages → "Start work" ticks the customer's bell live →
  prefs toggle gates the dev-email fallback → long history "Load
  older" (51 → 58 rows, button retires) → dark mode + 390px mobile
  with no h-scroll. Screenshots `scripts/verify-67…82`.
- **Demo flow**: sign in as Ngozi (`08012345678`) → open a listing →
  "Message {tailor}" → send a message (try including a phone number
  to see the nudge) → in a second browser as Amaka (`0800000002`)
  watch the Messages badge tick, open the thread (the badge clears),
  reply (Ngozi sees it live + typing dots) → toggle Settings →
  Notifications → Email → Messages on, then receive the dev-log email
  on the next message.

## Motion & accessibility rules (enforced)

- No `transition: all` anywhere in `src/` — exact properties only.
- No `scale(0)` entrances (start at `scale(0.95)` + `opacity: 0`).
- No ease-in on UI; enter/exit use `--ease-out`, on-screen moves
  `--ease-in-out`, drawers `--ease-drawer` (Vaul native 500ms — D-006).
- Keyboard-driven actions never animate (tab arrows disable the clip wipe;
  skip link and command-palette patterns are unanimated).
- UI state animations ≤ 300ms (drawers/modals per spec table; spinner and
  skeleton shimmer are constant-motion exceptions — D-007).
- Hover effects gated behind `@media (hover: hover) and (pointer: fine)`
  via the `hoverfine:` variant.
- `prefers-reduced-motion`: movement removed, colour/opacity kept, skeleton
  shimmer disabled.
- Money, measurements and order numbers render with tabular numerals
  (`.tnum`).

## Reviews & performance scoring (Step 12)

- **Reviews** (D-058, spec 3.8): only customers with a COMPLETED order
  can review — eligibility is structural (mine + COMPLETED + unreviewed
  in one WHERE clause; `Review.orderId` is unique so double submits
  collapse). Overall + fit/quality/communication/timeliness stars,
  10–2000-char body, up to 4 photos in the public `review` upload kind
  (`/api/files/review/…`, unsigned like portfolio — they render on the
  storefront). No customer edit/delete (moderation is Step 15). The
  tailor reply is one editable slot; the customer is notified on the
  first post only. The order page shows the form on COMPLETED orders
  and the posted review afterwards.
- **Performance metrics** (D-057): all six numbers (rating avg/count,
  completion, on-time, median response minutes, dispute rate) are
  recomputed from source rows by `src/lib/performance.ts` inside the
  caller's transaction at every transition that can move them (review
  submit, accept/counter-offer/decline, delivery, completion, refund,
  cancellation, SLA expiry). Median — not mean — response time; on-time
  judged at DELIVERED vs dueDate, unjudgeable rows excluded; null (not
  0) when there's no sample.
- **Escalation ladder** (D-059, spec 3.8 "warnings, then suspension"):
  sweep #4 in `/api/cron/order-sweeps` — ACTIVE tailors breaching the
  env-tunable thresholds get one warning; still breaching after
  `PERF_SUSPEND_AFTER_DAYS` (default 7) → SUSPENDED (out of search,
  storefront 404s). Recovery clears the warning. Un-suspension is a
  Step 15 admin action.
- **Surfaces**: storefront Reviews tab (distribution histogram + latest
  10 with replies and photos, AggregateRating JSON-LD already shipped in
  Step 6), `/studio/reviews` (all reviews + the five metrics + reply
  forms + warning banner), studio dashboard reputation card gains
  completion/dispute lines and a reviews link, account/mobile menus
  gain "My reviews".
- **Seed** (D-060): 22 historical orders (payments + balanced journals +
  full event chains) and 20 reviews are seeded, then the SAME
  recompute engine derives every metric — the numbers you see in the
  demo come from the same code path production uses.

Try it: sign in as Ngozi (`08012345678`), complete an order (see the
Step 10 walkthrough), then review it from the order page — photos
included. Sign in as Amaka (`0800000002`) → Studio → Reviews to reply
and watch the storefront update. `bun scripts/check-reviews.ts` runs
the 59-check adversarial suite (metric math vs fixtures, thresholds,
the full ladder over HTTP with backdated warnings, review integrity,
ledger balance).

## Payouts, earnings & statements (Step 13)

- **Payout rail** (D-063/D-064): `src/lib/payouts.ts` (provider
  interface: Paystack Transfers + dev simulator behind the same
  `PAYSTACK_SECRET_KEY` switch) and `src/lib/payout-flow.ts` (the one
  place payouts move — manual requests, weekly sweep, retry/stuck
  recovery all funnel through the same conditional-flip discipline).
  Two-phase accounting: request reserves (DR TAILOR_AVAILABLE / CR
  PAYOUTS), transfer.success settles (DR PAYOUTS / CR CASH), failure
  reverses exactly, a provider reversal claws back net — the global
  ledger stays balanced on every path.
- **Bank accounts** (D-063): the onboarding bank step AND the earnings
  page's inline updater call resolve → name-match → transfer
  recipient; only last4 + `providerRecipientCode` are stored (the full
  account number never touches the DB).
- **Balances by attribution** (D-065): a tailor's available / in-flight
  / escrow / lifetime numbers are aggregates over journal lines
  attributed through `orderId` / `payoutId` — the same helpers the
  earnings page, the dashboard card, the sweeps and the seed use.
- **Requesting money** (D-066): `/studio/earnings` — minimum
  ₦5,000 (`PAYOUT_MIN_NAIRA`), never above available, one in-flight
  payout per tailor, and the FIRST payout to a bank that has never
  received one requires a 2-second hold-to-confirm (spec Section 8).
  6-month net-earnings chart, payout history with bank snapshots, and
  monthly statements with CSV download (tailor-scoped route).
- **Webhook + sweeps** (D-067/D-068): `POST /api/webhooks/payouts`
  (HMAC-SHA512, reference-unique, amount-checked, replay-idempotent)
  and `POST /api/cron/payout-sweep` (Bearer `CRON_SECRET`): weekly
  auto-payout of the full balance (`PAYOUT_AUTO`), exponential-backoff
  retries (`PAYOUT_RETRY_MAX`) with admin alerts on terminal failure,
  and crash-stuck PENDING recovery. `/dev/payout` simulates transfer
  settlement by posting signed webhooks to the real endpoint.
- **Receipts** (D-070): paid orders show a Receipt card with a Print
  button that prints ONLY the receipt (print stylesheet scoped by a
  `print-receipt` body class).
- **Admin payout console** (approve/retry/export, spec 3.12) is
  deferred to Step 15 — recorded in DECISIONS.md as an open thread.

Try it: sign in as Amaka (`0800000002`) → Studio → Earnings — the
hold-to-confirm button guards her first payout to the new GTBank
account (her seeded payouts went to an old UBA account). Request one,
settle it at `/dev/payout`, then check the notification and the
statement CSV. `bun scripts/check-payouts.ts` (dev server up) runs the
adversarial suite: guardrails, journal math on every path, webhook
forgery/tamper/replay, sweep eligibility + backoff + stuck recovery,
statement math and CSV escaping — 94 checks, ledger balanced after
every group.

## Disputes & admin rulings (Step 14)

- **Opening a dispute** (D-072): a customer with a paid order can open
  one from the five in-work/delivered statuses — a calm collapsed
  affordance on the order page expands into the spec §8 step form
  (reason + evidence photos, review step, 2s hold-to-confirm).
  Eligibility is structural (my order + openable status + no dispute
  yet + a successful deposit), the conditional flip loses honestly
  against the auto-release sweep, and `Dispute.orderId` being unique
  collapses double-opens. The far end of the window IS the escrow
  auto-release: once the sweep completes the order, no dispute.
- **Evidence threads** (D-071/D-074): an append-only
  `DisputeMessage` table holds the conversation (customer opening,
  tailor response, both sides' evidence, platform notes). The
  tailor's FIRST message advances OPEN → TAILOR_RESPONDED (one
  conditional flip); admins can mark the case UNDER_REVIEW; threads
  close on resolve but rows live forever.
- **Private evidence** (D-075): dispute photos are a `dispute` upload
  kind served from `/api/files/dispute/[name]` with session + HMAC
  signature (30-min TTL, own signing domain, `private, no-store`) —
  readable only by the two parties and admins, unlike the public
  review photos.
- **The ruling** (D-073): escrow is frozen (zero journals) until an
  admin rules. RELEASE reuses the delivery-completion release path
  (`completeOrderAndRelease` grew a `from` parameter — one code path,
  zero drift); FULL_REFUND reuses `refundPaidOrder`; PARTIAL_REFUND
  posts one balanced four-line journal with fee = bps × (subtotal −
  refund) — the refunded share is never commissioned; REDO sends the
  order back to ADJUSTMENTS with no money moving (it later completes
  through the normal path). Double rulings are structurally
  impossible (conditional dispute flip).
- **Disputes console** (D-076): `/admin/disputes` (status tabs with
  counts, oldest-active-first, ledger-truth escrow per row) and
  `/admin/disputes/[id]` (both parties with dispute rates, order
  context, the thread with platform notes, and the ruling panel —
  four plain-language options, whole-naira partial input with a live
  kept-share preview, a note that lands in the thread/notifications/
  audit, hold-to-confirm). The admin home gains an "Active disputes"
  stat and console link.
- **Notifications** (D-074): `dispute.opened` / `dispute.responded` /
  `dispute.evidence_added` / `dispute.resolved` — SSE-live on both
  sides, prefs-gated email/SMS as usual.
- **Seed** (D-077): two fully-adjudicated histories (Chinedu
  PARTIAL_REFUND ending COMPLETED, Fatima FULL_REFUND ending
  REFUNDED) with complete journals and threads; the dispute rate
  counts OPENED disputes, result-independent.

Try it: sign in as Ngozi (`08012345678`), order from Amaka, pay (dev
sim), let Amaka start work — then "Open a dispute" on the order page.
Respond as Amaka (`0800000002`) from Studio → Orders (the thread card
sits at the top). Rule as the admin (`0800000001`) at
`/admin/disputes` — try a partial refund and watch the live preview.
`bun scripts/check-disputes.ts` (dev server up) runs 78 adversarial
checks: eligibility, thread semantics, ruling journal math on all four
outcomes, REDO round-trip, sweep-freeze interplay over HTTP, evidence
URL signing — ledger balanced after every group.

## Build order (spec Section 14)

1. ✅ Scaffold: tokens, dark mode, layout shell, Toaster (fonts re-skinned post-Step-11: Figtree + Geist Mono, see DECISIONS D-056)
2. ✅ UI kit (verified against Sections 7–12 on the homepage playground)
3. ✅ Prisma schema + seed
4. ✅ Auth, roles, role switching, RBAC helpers (phone OTP, dev delivery)
5. ✅ Tailor onboarding + KYC + admin verification queue
6. ✅ Listings CRUD + public storefront + listing pages
7. ✅ Search, filters, categories, nearby sorting, favourites
8. ✅ Measurements profiles + cart per tailor + fulfilment + addresses + checkout
9. ✅ Payment provider + Paystack/dev-sim + webhook + escrow ledger
10. ✅ Order lifecycle: accept/counter-offer, status pipeline, event log,
    milestones, fitting rounds, delivery confirmation code, auto-release +
    SLA sweeps, cancellation matrix, studio board + workspace
11. ✅ Chat (realtime SSE) + notifications: order chats + listing
    inquiries, attachments, read receipts, typing, leakage guardrails,
    in-app bell + email/SMS fallback, due-date reminder sweep
12. ✅ Reviews + performance scoring: eligibility-gated reviews with
    photos + replies, the metrics recompute engine, and the
    warning→suspension escalation sweep
13. ✅ Payouts, earnings dashboard, statements, customer receipts
14. ✅ Disputes + admin rulings: evidence threads with private signed
    photos, four-outcome rulings sharing the Step 10 escrow exits,
    sweep-freeze interplay, disputes console
15. ✅ Admin platform layer: GMV dashboard, orders/ledger/payouts
    consoles, moderation (listings/reviews/flags/tailors), coupons with
    the promo top-up journal, editable commission default, audit log,
    CSV exports
16. ✅ SEO, performance, accessibility, motion audit; Playwright for the
    full order→payout path (robots/sitemap/icons/OG/JSON-LD/canonicals,
    contrast + focus + structure hardening, Lighthouse a11y/SEO 100,
    23-test E2E suite green on the production build)
17. Deploy, env vars, webhooks, domains, monitoring, backups
…(see the spec for the full ladder; each step lands with its own review)

## Admin platform layer (Step 15)

The full spec 3.12 surface, behind one nav rail (`AdminNav` — sticky
rail on desktop, chip strip on mobile; no animation per the admin motion
discipline):

- **GMV dashboard** (`/admin`): GMV (Σ totals of deposited orders),
  realized fees + take rate, escrow held, tailor payable, promo spend,
  payout health, a server-rendered 12-week GMV bar (inline SVG,
  aria-labelled per bar), orders-by-status strip, and count cards that
  route into their consoles. Every number is ledger truth (D-079).
- **Orders + escrow** (`/admin/orders`): status tabs, search, and a
  read-only detail with the money breakdown (including the coupon
  line), events, milestones and per-order ledger. Pre-delivery paid
  orders offer the admin refund — reason required, hold-to-confirm,
  the shared `refundPaidOrder` orchestrator; DELIVERED belongs to the
  confirm window, DISPUTED to the disputes console (D-083).
- **Ledger** (`/admin/ledger`): per-account balances (PROMO_EXPENSE
  included), a filterable entry browser, the global balanced invariant
  and the CSV export honouring the same filter.
- **Payouts** (`/admin/payouts`): status tabs with counts + sums and
  RETRY on FAILED payouts (re-arm + provider drive, idempotent by the
  conditional flips). No approval gate by design (D-070/D-084).
- **Coupons** (`/admin/coupons`): create (percent XOR naira, max uses,
  expiry), pause/activate, delete-when-unused. The checkout applies
  codes on the review step; the discount is re-judged inside the
  placement transaction. Platform-funded: escrow holds the discounted
  total and PROMO_EXPENSE tops the tailor up to the pre-discount value
  at release — the fee is commissioned on the pre-discount subtotal
  (D-080).
- **Fees** (`/admin/fees`): the editable platform default
  (`commission.default` in PlatformSetting, hold-to-confirm) + per-tailor
  overrides. Resolution: tailor override > setting > env > 10%. Fees
  freeze per order at release, so changes only affect future releases
  (D-081).
- **Moderation**: listings deactivate/reactivate (the studio is always
  notified), reviews hide/restore (the rating aggregate recomputes —
  verified live 4.8→4.78→4.8) with the storefront's quiet report
  affordance (the audit log is the report store), tailors suspend (with
  reason) / restore — the Step 12 un-suspension debt — and the flags
  console (leakage feed + refund-heavy studios/customers) (D-082).
- **Audit log** (`/admin/audit`): latest-first, action-prefix + actor
  filters, meta chips, 50/page — every admin action and key product
  event lands here (D-085).
- **CSV exports** (`/admin/export/[ledger|payouts|orders]`): same
  filters as the consoles, RFC-4180, the ledger file carries a
  reconciliation footer (DR/CR sums + balanced yes/no).

Demo coupons: `WELCOME10` (10% live) · `LAGOS5K` (expired) · `FIRST10`
(exhausted). The seeded ₦45,000 payout failure for Amaka is terminal
for the automatic retry sweep but retryable by hand from the console.

## SEO, performance, accessibility, motion + E2E (Step 16)

The audit-and-hardening pass over the finished product (spec Section
15), verified against the PRODUCTION build.

- **SEO**: `robots.txt` via the Next metadata route (private surfaces
  disallowed, sitemap advertised), `sitemap.xml` (categories, ACTIVE
  tailors, active listings), brand favicon/app-icon/OG card generated
  from the needle-and-thread mark, JSON-LD `@graph` on every public
  page (Service+offers+BreadcrumbList, LocalBusiness+BreadcrumbList,
  WebSite+SearchAction), canonicals that collapse filter permutations,
  and `noindex` on every private layout (D-087).
- **Contrast**: all five light-mode text tokens (accent-text, muted,
  success, warning, danger) now clear WCAG AA 4.5:1 on white, surfaces
  AND their own tinted chips; includes the axe clip-path-blindness
  fixes for the tabs copy layer and hold-to-confirm overlays (D-088).
- **Focus**: the Button `outline-none` that suppressed every keyboard
  focus ring is gone; the skip link now MOVES focus (`tabIndex=-1` on
  `#main`); a keyboard spec asserts skip-link jumps, ten visible tab
  stops, lightbox Escape, roving tabindex tabs with the wipe disabled,
  and stepper focus retention (D-089).
- **Structure**: sr-only h2 panel headings fix every heading-order
  gap; the account menu reads its full name via sr-only text (D-090).
  The GMV chart's bars are aria-hidden graphics with an sr-only weekly
  data list (D-091).
- **Motion audit**: the full Before/After/Why table for all 15 animated
  interactions — exactly 7 keyframes, hover effects gated to
  hover-capable devices, keyboard-driven changes never animate, and a
  global `prefers-reduced-motion` kill-switch with component-level
  overrides (D-094).
- **E2E (Playwright, production build)**: 23 tests — 8 SEO surface, 9
  axe audits (public + customer/tailor/admin consoles, checkout steps
  inline), 5 keyboard journeys, and the full chain: one WELCOME10 order
  placed, accepted, paid into escrow through the dev simulator,
  started, finished, delivered with the hand-over code, confirmed by
  the customer, released from escrow, paid out and settled through the
  dev bank simulator — money asserted at every hop (D-092/D-093).
  Run it with the production server up:
  `npm run build && npm start` then `npx playwright test`
  (auth states auto-managed in `.auth/`, one OTP per role per run).

Lighthouse on the five public pages: a11y 100 and SEO 100 everywhere,
performance 89-99 across runs (sandbox throttling noise — unthrottled
loads are console-error clean). Unused dependencies (recharts wrapper,
framer-motion) are recorded in DECISIONS.md for a later cleanup, not
removed here (D-095).

## Custom request board (post-spec, D-112)

Customers who don't see the right service can now **post a brief** instead of
hunting listings: `/requests/new` collects the job (category, description,
budget ceiling, deadline, who supplies the fabric, up to 6 inspiration
photos, an optional frozen measurement-profile snapshot) and matching
tailors — ACTIVE studios whose onboarding categories include the brief's —
get notified and bid from **Studio → Request board** (`/studio/requests`).
One bid per studio, editable while it waits; the customer compares bids on
the brief page and awards one.

Awarding converts the brief into a **standard order** at the bid's price —
the tailor accepts it through the normal respond flow (capacity check,
delivery fee, due date, SLA) and the customer pays into escrow exactly like
any other order. Money never touches the board itself; the brief's photos
land on the order's reference images; rival bids stay private (a count
only). Briefs auto-close after 14 days (`REQUEST_EXPIRY_DAYS`), and the
sweep notifies everyone once. The demo seed ships three briefs (two open
with waiting bids, one closed) so the board is populated on first run.

## Deployment & operations (Step 17)

The final spec step: deploy, env vars, webhooks, domains, monitoring,
backups. `deploy/` holds the operator-owned production surface — start
with **`deploy/OPERATIONS.md`**, the complete runbook (go-live
checklist, env reference, incident playbook, upgrade + restore
procedures, Postgres graduation path).

Hosting on **render.com** instead of a VM? `render.yaml` at the repo
root deploys the same app as a Render Blueprint — one web service
(bun on the native Node runtime) with a persistent disk at `/data`,
plus the two sweep cron jobs — and `deploy/RENDER.md` is the
Render-specific runbook. The build is database-free since D-105
(`generateStaticParams` + sitemap degrade gracefully when the DB isn't
reachable at build time, as on Render's disk-less build pipeline).

- **Health contract** — `GET /api/health`: DB reachable + **ledger
  balances** + uploads writable; 200/503 with per-check detail,
  `no-store`. Verified both directions: a live-corrupted ledger flips
  it to 503 with `ledger ok=false`; an unwritable UPLOAD_DIR fails the
  third check (D-097). Point uptime monitors here and alert on ≠ 200.
- **SQLite hardening** — probe-verified pragmas (D-100): the Prisma
  engine already guarantees `busy_timeout=5000` + `foreign_keys=ON`
  per connection; `src/lib/db.ts` flips WAL at boot (idempotent,
  persistent, self-healing after restores) and query logging is now
  dev-only. `scripts/verify-sqlite-pragmas.ts` re-proves it anytime.
- **Monitoring** — Sentry runtime-only (D-098):
  `src/instrumentation.ts` + `SENTRY_DSN`. No build wrapper, no client
  bundle, no tracing; empty DSN loads nothing. `onRequestError`
  forwards route-scoped failures with context.
- **Backups + restore** — `scripts/backup.ts`, dialect-branched (D-106):
  `VACUUM INTO` snapshot (SQLite) / `pg_dump --format=custom` (Postgres,
  honest `SKIPPED` if the binary is absent) + uploads tar + SHA-256
  manifest + retention (7 daily / 4 weekly). `deploy/restore.sh` is the
  drill: verify → boot the restored DB on :3001 → require health 200.
  Executed and passed end-to-end (D-099); Supabase-side layers in
  `deploy/SUPABASE.md` §7.
- **Reverse proxy + systemd** — `deploy/` holds the production proxy
  config (auto-TLS, security headers, SSE no-buffering on
  `/api/events`, upload ceiling) and five units: the app
  (EnvironmentFile — the standalone server does NOT read .env itself —
  loopback bind, `ProtectSystem=strict` with `ReadWritePaths=/data`),
  two sweep timers hitting the CRON_SECRET endpoints every 15 min, and
  the nightly backup timer (D-096/D-101).
- **Env contract** — `.env.production.example` documents every var the
  code can read; `bun scripts/check-env.ts` fails on drift between
  code and templates (it caught three on its first run).
  `deploy/gen-env.sh` generates the secret half of a production env
  (D-103).

Schema sync: SQLite dev stays `db push`-based (D-102); the Postgres
production path uses committed `prisma/migrations` applied via
`migrate deploy` (D-106), and the build generates the right Prisma
client by sniffing `DATABASE_URL` (D-107, `scripts/prebuild.mjs`).
`@playwright/test` is pinned exact after a caret drift silently broke
the browser-cache match (D-104).

**Verification for this step:** proxy config + systemd units
structurally validated; health 200 healthy / 503 on corrupted ledger /
503 on unwritable uploads; Sentry boot proofs with and without a DSN;
backup → manifest → retention (synthetic aged backups) → full restore
drill with boot smoke; check suites 415/415 (admin 125, payouts 94,
disputes 78, order-flow 59, reviews 59); Playwright 23/23 on the
production build; tsc + eslint clean.
