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
- **Hosting: SQLite is the launch target** (user-confirmed, D-001) on a
  persistent-disk host (VPS / Fly.io volume / Railway / Render) via the
  standalone build; PostgreSQL is the documented graduation path. Not
  classic serverless — the DB file needs a persistent filesystem.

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
      (dashboard)/        # tailor dashboard (RBAC: TAILOR)
      onboarding/         # become-a-tailor preview (any signed-in user)
    signin/               # 2-step phone-OTP form
    after-signin/         # role-aware post-login bounce
    actions/auth.ts       # switchRoleAction (server action)
    api/auth/             # NextAuth handler + OTP request endpoint
  components/
    auth/signin-form.tsx  # phone → code steps, dev-code display
    header/               # account menu (role switcher) + mobile drawer
    demo/                 # UI kit verification playground (Step 2)
    ui/                   # the kit: button, input, field, dialog, drawer,
                          # popover, tooltip, tabs, card, skeleton, sonner…
    site-header.tsx       # session-aware marketplace header (server)
    site-footer.tsx       # footer with escrow trust line
    tailor-card.tsx       # photo-first tailor card
    save-button.tsx       # optimistic favourite (transition pulse)
  lib/
    auth.ts               # NextAuth options (Credentials: phone-otp, JWT)
    rbac.ts               # getCurrentUser/requireUser/guardRole — DB-backed
    otp.ts                # hashed codes, expiry, attempts, atomic consume
    phone.ts              # NG phone normalization (client-safe)
    sms.ts                # SmsProvider interface: dev + Termii
    rate-limit.ts         # in-memory fixed-window limiter
    db.ts                 # Prisma client singleton
    format.ts             # money (integer minor units → display), ratings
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
- **Demo flow**: sign in as Ngozi → complete the wizard → sign in as
  Admin → review & approve → Ngozi's studio is live. Tunde
  (`0800000005`) starts PENDING_REVIEW in the queue.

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

## Build order (spec Section 14)

1. ✅ Scaffold: tokens, fonts (Fraunces + Geist), dark mode, layout shell, Toaster
2. ✅ UI kit (verified against Sections 7–12 on the homepage playground)
3. ✅ Prisma schema + seed
4. ✅ Auth, roles, role switching, RBAC helpers (phone OTP, dev delivery)
5. ⏳ Tailor onboarding + KYC + admin verification queue
…(see the spec for the full ladder; each step lands with its own review)
