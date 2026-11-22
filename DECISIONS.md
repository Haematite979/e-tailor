# Decisions Log

Every non-trivial decision made during the build that did **not** require a
product-level call on payments, escrow, or the data model. Anything that
touches those three areas is flagged here for review and confirmed before
the step that depends on it.

Format: `D-### | Step | Decision | Why | Alternatives considered`

---

## D-001 · Step 1 · Database is SQLite in this sandbox; PostgreSQL remains the production target
**Decision:** The build spec (Section 1) targets PostgreSQL. This development
sandbox has no Postgres server or Docker available, so the local database is
SQLite behind the same Prisma schema and `DATABASE_URL`.
**Why:** Keeps Steps 1–3 fully buildable and verifiable here; the schema is
written to port cleanly.
**Review needed:** No product impact. Before deploying, point
`DATABASE_URL` at managed Postgres and run `prisma migrate`.

**Update — user-confirmed: SQLite is the launch hosting target, not just a
sandbox convenience.** The user intends to self-host on SQLite.
Consequences:
- Postgres remains the documented graduation path; the swap is still a
  `provider` + `DATABASE_URL` change plus `prisma migrate` — no rewrite.
- Spec Section 1's "Vercel + managed Postgres + Redis" stack assumption is
  superseded by self-hosting. The build already emits a standalone server
  (`next build` → `.next/standalone/server.js`, run with bun/node; a
  Caddyfile sits in the repo root), which fits VPS / Fly.io volume /
  Railway / Render-persistent-disk hosting. Classic serverless (Vercel
  functions) is off the table for SQLite — ephemeral filesystem.
- Production `DATABASE_URL` should be an **absolute path on the persistent
  volume** (e.g. `file:/data/custom.db`), outside the app directory, so
  redeploys never touch the database file.
- Deployment hardening queued for the deploy step: `journal_mode=WAL` +
  `busy_timeout` + `foreign_keys` pragmas, scheduled backups (Litestream or
  `VACUUM INTO`), `prisma migrate deploy` instead of `db push`, and
  watching for write contention (the single-writer graduation trigger).
- Concurrency note: the escrow ledger is append-only, short transactions —
  well within SQLite's capacity at launch volume.

## D-002 · Step 3 · Spec's `String[]` fields stored as `Json` (dev), `String[]` on Postgres
**Decision:** Fields the spec sketch declares as scalar lists
(`roles`, `media`, `fulfilment`, `measurementFields`, `refImages`, `photos`,
`evidence`, `attachments`) are `Json` columns in the local schema because
Prisma does not support scalar lists on SQLite.
**Why:** Same shape and values, one storage encoding difference. Type safety
is preserved via the unions in `src/lib/types.ts` (`Role`,
`FulfilmentMethod`, …).
**Review needed:** ⚠️ This is a data-model representation choice. The
Postgres migration is mechanical (`Json` → `String[]`, or keep `Json`).
**Flagged for your confirmation before Step 4**, though nothing in the app
layer changes either way.

**Update — resolved by the SQLite hosting decision:** `Json` stays on both
providers (Prisma 6.x supports `Json` on SQLite *and* PostgreSQL, verified
empirically in this build), so no migration is needed in either direction.
Scalar `String[]` remains unnecessary. Nothing in the app layer changes.

## D-003 · Step 3 · Schema kept faithful to the Section 4 sketch; additions are engineering hygiene only
**Decision:** Every model, field, enum and relation from the spec sketch is
present with the same names. Additions limited to: `updatedAt` on mutable
roots (User, TailorProfile, Listing, Order, Conversation, Message, Dispute,
Payout), query indexes (order-by-customer/tailor/status, escrow
auto-release scan, message/conversation timelines, notification unread),
`onDelete` behaviours (financial records `Restrict`, order children
`Cascade`, address on order `SetNull`), `submittedAt/reviewedAt` on
KycSubmission, and `isDefault` on Address.
**Why:** None of these change the product semantics; all serve correctness
(listener jobs, admin lists) or integrity.
**Not added on purpose:** a `PlatformSetting` model for the configurable
commission — the sketch has `commissionBps` per tailor plus a "platform
default". Where that default lives is a product/data-model question →
**asked before Step 9 (payments)** rather than decided unilaterally.

## D-004 · Step 3 · String-typed status fields per sketch, typed in TS
**Decision:** `Payment.kind/status`, `Quote.status`, `KycSubmission.status`,
`Dispute.resolution` stay `String` as in the sketch (the sketch only
enumerates OrderStatus, TailorStatus, PayoutStatus, DisputeStatus).
TypeScript unions in `src/lib/types.ts` keep app code safe.
**Why:** Schema-faithful; avoids inventing enums the sketch deliberately
left loose (payment provider states vary).
**Review needed:** Tightening these to Prisma enums later is a
straightforward migration if you prefer.

## D-005 · Step 1 · Dark mode via `[data-theme="dark"]` + next-themes
**Decision:** Exactly the selector from Section 6, driven by `next-themes`
with `attribute="data-theme"`, system default, persisted choice,
`disableTransitionOnChange`.
**Why:** Spec verbatim; next-themes avoids the flash-of-wrong-theme without
custom scripting.

## D-006 · Step 2 · Drawer (Vaul) enter/exit runs at Vaul's native 500ms
**Decision:** Vaul writes its own inline `transition: transform .5s
cubic-bezier(0.32,0.72,0)` (the spec's `--ease-drawer` curve) during open,
drag and close. My CSS sets 300ms in / 250ms out, but inline styles win.
**Why:** Section 7.2's own table allows drawers 200–500ms and Section 9
says 300–500ms; Vaul's physics (velocity dismiss ~threshold, damping past
boundaries, direct transform writes) is exactly what Section 9 mandates and
fighting it with `!important` would break drag-release behaviour.
**Review needed:** If you want a hard <300ms drawer, say so and I'll force
`transition-duration: 250ms !important` on `[data-state]` — it works, it
just deviates from Vaul's tuned feel.

## D-007 · Step 2 · Constant-motion exceptions to the 300ms cap
**Decision:** Two loops exceed 300ms by design and stay: the button spinner
(700ms `linear`) and the skeleton shimmer sweep (1.8s, paused under
`prefers-reduced-motion`).
**Why:** Section 7.3's easing table routes constant motion (progress,
marquee) to `linear` and these are ambient indicators, not UI state
transitions. The 300ms cap governs enter/exit/hover feedback.

## D-008 · Step 2 · Tab indicator uses the Section 8 duplicate-list + clip-path technique
**Decision:** `TabsList` renders the real Radix triggers plus an
`aria-hidden` duplicate layer styled as active, revealed by an animated
`inset()` clip. Keyboard interactions set `data-keyboard` which disables the
clip transition (Section 7.2 rule 1: keyboard-driven actions never animate).
**Why:** Spec-mandated pattern; text colour cross-fades seamlessly with the
clip wipe.

## D-009 · Step 2 · `.pressable` owns the transition list
**Decision:** Elements using `.pressable` must not also carry Tailwind
`transition-*` utilities (utilities layer beats components layer and would
drop the 160ms transform press feedback — caught during browser
verification).
**Why:** One class owns press feedback exactly per spec: `transform 160ms
var(--ease-out), background-color/color/border-color 150ms ease-out`.

## D-010 · Step 2 · Local SVG placeholders instead of remote stock photos
**Decision:** Portfolio/seed images are deterministic, fabric-textured SVGs
generated by `scripts/gen-portfolio-placeholders.ts` and served from
`/public/img/portfolio`.
**Why:** Works offline and on slow networks (Section 0), no remote fetches,
tiny payload. `next/image` is used with reserved aspect ratios and `sizes`
so swapping in real photography later is a data change, not a code change.

## D-011 · Steps 1–3 · Homepage doubles as the layout shell + UI kit verification page
**Decision:** Since this sandbox exposes only `/`, the homepage hosts the
marketplace shell (header, footer, hero, categories, seeded tailors,
how-it-works) plus a "UI kit" section exercising every Step-2 component —
including the Section 8 hold-to-confirm pattern.
**Why:** Step 2 requires verifying each component against the motion rules;
this makes that verification visible and clickable. Nav links are anchors
for now; real routes arrive with Steps 4–7.

## D-012 · Step 3 · `aria-modal="true"` added explicitly to Dialog/Drawer content
**Decision:** This Radix version sets `role="dialog"` + focus trap + ESC but
does not emit `aria-modal`; the kit adds it.
**Why:** Section 11 lists `aria-modal` explicitly for dialogs and drawers.

## D-013 · Step 2 · All `transition: all` removed from the entire `src/`
**Decision:** Beyond the kit, the untouched shadcn inventory files that
shipped with `transition-all` (switch, navigation-menu, input-otp, progress,
accordion, sidebar handle) were re-scoped to exact properties.
**Why:** Section 16 acceptance says no `transition: all` in the codebase —
even for components not yet imported.

## D-014 · Step 4 · Phone OTP is the sign-in method; email/Google deferred
**Decision:** NextAuth v4 Credentials provider with id `phone-otp`
implements the spec's primary auth ("sign-up by phone OTP"). The OTP
request endpoint is `/api/auth/otp/request` (zod-validated, origin-checked,
rate-limited). Delivery goes through a `SmsProvider` interface: a
`DevSmsProvider` (logs + returns the code for on-screen display, clearly
marked) and a wired `TermiiSmsProvider` (needs `TERMII_API_KEY`).
Email and Google providers from Section 1 are **not** configured yet —
no keys exist in this environment; adding them later only touches the
`providers` array in `src/lib/auth.ts`.
**Why:** Market reality (Section 0: mobile-first, phone-first users);
no credentials to configure external providers; provider pattern keeps
the swap mechanical.
**Review needed:** pick the SMS provider (Termii vs Twilio) before
production and set `SMS_PROVIDER` + keys; decide whether email/Google
sign-in is wanted at launch.

## D-015 · Step 4 · `OtpCode` table added — additive engineering table
**Decision:** New Prisma model `OtpCode` (phone, codeHash, expiresAt,
consumedAt, attempts) stores hashed 6-digit codes; single active code per
phone; max 5 verify attempts; atomic consumption.
**Why:** Phone OTP requires server-side code storage; hashing + pepper +
attempt caps are the baseline protections. This is an implementation
table like `AuditLog` — it stores no product data and doesn't alter any
spec model. Flagged here since it is technically a data-model addition:
veto now if you want codes stored differently (e.g. Redis).

## D-016 · Step 4 · JWT sessions carry identity only; DB is the role source of truth
**Decision:** NextAuth JWT strategy (no adapter/session tables — smaller
data-model footprint). The token stores `id`/`name`/`phone`; **roles are
never read from the token**. `src/lib/rbac.ts` re-reads roles from the DB
on every guarded render, so grants/revocations apply immediately and a
stale token can't grant access.
**Why:** Section 13 mandates server-side authorization on every
route/action; DB-as-truth is the only way to keep that true with stateless
sessions.

## D-017 · Step 4 · Role switch = `active_role` cookie + server action + `/after-signin` bounce
**Decision:** Spec 3.1's "role switch in the header" is implemented as an
`active_role` httpOnly cookie set by `switchRoleAction` (validated against
the user's DB roles — forged values no-op). The header shows the switcher
when a user holds >1 role. `/after-signin` reads the cookie post-login and
redirects to the matching area home (customer → `/account`, tailor →
`/studio`, admin → `/admin`); an explicit `callbackUrl` always wins.
Seeded demo: Ngozi is CUSTOMER + TAILOR with a DRAFT studio.
**Why:** Routes are already role-partitioned; the switch is a *view*
preference, not a security state — security lives in the layouts/DB.
Also removed: the header's fake "3 unread messages" button (dead UI;
messages arrive with Step 11).

## D-018 · Step 4 · In-memory rate limiting
**Decision:** Fixed-window limiter (Map) in `src/lib/rate-limit.ts`:
OTP — 1/phone/60s, 5/phone/hour, 10/IP/hour; codes — 5 verify attempts.
**Why:** Matches the single-instance self-hosted SQLite target (D-001).
If the app is ever scaled horizontally, swap the Map for Redis — the call
sites don't change.
**Review needed:** none for launch; revisit if scaling.

## D-019 · Step 4 · Next 16 `proxy.ts` does the coarse gate; layouts enforce roles
**Decision:** Next 16 renamed `middleware.ts` → `proxy.ts`. Ours only
checks token presence for `/account|/studio|/admin` and bounces to
`/signin?callbackUrl=…`. Role enforcement happens in the area layouts
via `guardRole`/`requireUser` (DB-backed), so proxy bypass or stale JWT
claims can't expose anything.
**Why:** Edge/proxy can't reach SQLite; coarse-at-edge + strict-at-render
is the correct split for this stack.

## D-020 · Step 4 fix · Proxy-aware origin trust (dev preview)
**Context:** Users browse the dev deployment through the platform preview
gateway (`preview-chat-<session>.space-z.ai`), which proxies to
localhost:3000 and rewrites `host`/`x-forwarded-host` to its internal
host. The browser's `Origin` (preview domain) then matched nothing → the
OTP endpoint's CSRF check returned 403 "Bad origin"; Next's dev origin
guard warned on `/_next/*`; Server Actions (role switcher) would abort
with "Invalid Server Actions request"; sign-out redirected to the
unreachable absolute `NEXTAUTH_URL` host.
**Decision:**
1. `next.config.ts`: `allowedDevOrigins: ["*.space-z.ai"]` (wildcard —
   the preview subdomain changes per chat session) +
   `experimental.serverActions.allowedOrigins: ["*.space-z.ai"]`.
   Note: defining `allowedDevOrigins` switches Next's dev guard from
   warn-mode to block-mode — localhost stays auto-allowed.
2. OTP `sameOrigin` now trusts an origin matching: the direct `host`,
   `x-forwarded-host` (Caddy/production), the `NEXTAUTH_URL` host, the
   preview gateway's `abc` header (the exact public subdomain of THIS
   session — a page hosted on a different preview subdomain cannot match
   it), `preview-<x-session-id>`, or an optional `ALLOWED_ORIGIN_HOSTS`
   env list (`*.suffix` wildcards supported).
3. Sign-out uses `signOut({ redirect: false })` + client-side
   `window.location.assign("/")` — stays on the current origin instead of
   next-auth resolving the relative callbackUrl against the absolute
   `NEXTAUTH_URL`.
**Why:** Browsers cannot forge host/forwarded/`abc` headers cross-site
(custom headers need a CORS preflight we never grant; form posts can't
set them), so the CSRF guarantee holds. Verified: preview sign-in,
role-switch action, and sign-out all work; `evil.example.com` and a
foreign preview subdomain still get 403.
**Production note:** behind Caddy the `x-forwarded-host` path covers the
public domain — no env change needed. `NEXTAUTH_URL` must be set to the
public origin at deploy time.

## D-021 · Step 5 · TailorProfile gains `categoryIds` + `workingHours` (Json)
**Context:** Spec 3.1's onboarding wizard requires "categories" and
"working hours" as inputs, but the Section 4 data-model sketch's
TailorProfile has neither. Additive, nullable columns — flagged per your
rule 3 (data-model changes get reported).
**Decision:** `categoryIds Json?` (array of category ids) and
`workingHours Json?` ({ mon…sun: {open, close} | null }). At launch
scale, category filtering reads ACTIVE tailors and filters in app code
(same pragmatic tier as the LIKE search); the Postgres-scale upgrade is
a join table + proper indexes. db push applied; no data loss possible
(both columns nullable).
**Alternatives rejected:** a TailorCategory join table now (more
"correct" but another model for launch-scale reads that don't need it);
skipping the fields (the spec mandates them in the wizard).

## D-022 · Step 5 · Local-filesystem storage with S3-shaped interface
**Context:** Spec 2 wants S3-compatible storage — public bucket for
portfolio, PRIVATE bucket for KYC with short-lived signed URLs and
access logging (Section 13). Launch target is a self-hosted persistent
disk (D-001); no S3 credentials exist in dev.
**Decision:** `src/lib/storage.ts` writes to `UPLOAD_DIR`
(default `<cwd>/uploads`, `/data/uploads` on a server) behind a
provider-shaped API (`saveBuffer`/`readStored`/`deleteStored` +
`signKycUrl`). Portfolio files serve publicly via
`/api/files/portfolio/[name]` (immutable cache, fixed content types,
filename regex blocks traversal); KYC files serve via
`/api/files/kyc/[name]?exp&sig` which requires (1) an ADMIN session,
(2) a valid unexpired HMAC signature (key derived from NEXTAUTH_SECRET
with a domain label, 10-minute TTL), and (3) writes a `kyc.view` audit
row on every access. Uploads (`POST /api/uploads`) are session-gated,
rate-limited (20/user/10min, 40/IP/10min), size-capped (8MB portfolio /
10MB KYC), and magic-byte sniffed — the declared content type is never
trusted; SVG is never accepted.
**Why:** matches the private-bucket + signed-URL + access-logging
requirements on a disk host; swapping to S3 later only reimplements
this one module. Verified by curl matrix: no-sig → 403, tampered → 403,
non-admin → 403, admin+valid → 200 (and each 200 audit-logged).
**Note:** orphaned files (uploaded but never submitted) are an accepted
dev artifact; a cleanup job is queued for launch hardening.

## D-023 · Step 5 · KYC draft lifecycle via the String status column
**Decision:** KycSubmission.status (String per the spec sketch) holds
the documented union DRAFT | PENDING | APPROVED | REJECTED. The wizard
upserts a DRAFT row the moment KYC files land (so refreshes never lose
uploads — Section 10 persistence), and `submitForReview` flips it to
PENDING in the same transaction that sets TailorProfile to
PENDING_REVIEW. Rejection stores `"<CODE> — <note>"` in the single
`reason` column (codes in `src/lib/kyc.ts`); the wizard re-opens for
DRAFT/REJECTED studios only — PENDING is frozen, ACTIVE/SUSPENDED are
Studio-settings territory. No schema change.
**Why:** keeps the sketch's one-status-one-reason shape while getting
full draft/resubmit semantics; `reviewedBy`/`reviewedAt` also get reset
on resubmission so stale review metadata can't leak.

## D-024 · Step 5 · Keyless maps: Leaflet + OSM tiles + Nominatim proxy
**Context:** Spec 3.1 wants "address + map pin"; Google Maps needs a
billed API key.
**Decision:** Leaflet (imperative, dynamically imported — no SSR
issues) with OpenStreetMap raster tiles (light) and CartoDB dark tiles
when the app theme is dark. Address search goes through
`/api/geocode`, our rate-limited (10/IP/min) + 1-hour-cached proxy to
Nominatim with an identifying User-Agent (their usage policy); results
are Nigeria-bounded. Reduced motion disables Leaflet's zoom/fade
animations (Section 8). Pin also works by click/drag without any
search — a Nominatim outage degrades gracefully.
**Why:** zero keys, zero cost, self-host friendly (D-001 aligned).
Upgrade path: swap the tile URL + geocode proxy if a paid provider is
ever wanted.

## D-025 · Step 5 · Static NG bank list; provider verification at Step 9
**Decision:** `src/lib/banks.ts` ships the ~21 major Nigerian banks
with CBN/Paystack-convention codes; the wizard validates NUBAN format
(10 digits) client + server side and stores bankCode + last4 only
(full numbers are never persisted — matching the spec sketch's
`accountNumberLast4`). `providerRecipientCode` stays "" until Step 9
creates real Paystack transfer recipients, at which point the code list
should be verified against Paystack's live /bank endpoint.
**Why:** collecting payout details is required to complete a full
application, but name-verification belongs to the payment provider —
per your rule 3, the actual provider integration design comes back for
review in Step 9 before any money-adjacent code ships.

---

## D-026 · Step 6 · `Listing.slug` column (additive; flagged per rule 3)
**Decision:** added `slug String @unique` to Listing. Spec Section 2
routes public service pages as `/services/[slug]`, but the Section 4
sketch omitted the column. Slugs are generated once at creation from the
title (`slugify` + `-2/-3` clash suffix, globally unique) and never
re-rolled on edits, so external links stay stable. `db push --force-reset`
was used (dev DB only — the seed recreates all data; production will use
`prisma migrate`).
**Why:** additive, nullable-free column required to build the spec's own
URL shape; flagged here per rule 3 (data-model changes get reported).

## D-027 · Step 6 · Listing photos as a third upload kind
**Decision:** extended the storage layer with a `listing` kind
(`uploads/listing/`, public, images only, 8MB) alongside `portfolio`;
added `/api/files/listing/[name]` and extracted the shared public-asset
responder into `src/lib/serve-file.ts` (portfolio route now uses it too).
**Why:** service photos are public content like portfolio (same
immutable-asset semantics, CSP sandbox, nosniff), but a distinct kind
keeps audit actions (`upload.listing`) and future size/type policies
separable from portfolio uploads.

## D-028 · Step 6 · Draft→publish lifecycle on `Listing.active`
**Decision:** the wizard's step 1 creates the row with `active: false`
(draft); only the final step or the manager toggle can set it live, and
publishing requires ≥1 photo and ≥1 fulfilment method (enforced
server-side in `setListingActive`). Public pages render a service only
when `listing.active && tailor.status === "ACTIVE"`. The manager labels
every inactive row "Paused" (no separate draft/paused distinction —
nothing in the sketch tracks "ever published", and the distinction
carries no customer-facing meaning).
**Why:** mirrors the onboarding draft lifecycle (D-023) so a half-filled
listing can never be bought; the studio-status gate means a pending
studio's "live" listings stay invisible until approval, matching
spec 3.1's "only ACTIVE tailors appear in search".

## D-029 · Step 6 · Listing categories constrained to the studio's categories
**Decision:** `saveListingBasicsAction` rejects a category outside the
tailor's declared `categoryIds` (edge case: a tailor with no categories —
role granted outside the wizard — may pick any). The edit page always
includes the listing's current category even if the studio's list has
moved on. Measurement requirements are NOT stored on the listing: they
come from the category (`measurementFields`), displayed via the shared
label map in `src/lib/catalog.ts` (also the foundation for Step 8's
checkout forms).
**Why:** keeps storefronts coherent (a suit shop doesn't list bridal
gowns) and avoids duplicating platform-controlled schema per listing —
spec 3.2 says the *platform category schema* defines measurement fields.

## D-030 · Step 6 · Interim order CTA on service pages
**Decision:** the order panel is fully real today (package/add-on
selection, integer-kobo totals, mobile sticky bar per Section 6), but
"Order now" does not start checkout — checkout is Step 8 of the build
order. Anonymous users are bounced to
`/signin?callbackUrl=/services/[slug]` (spec 3.1: browse now, account at
checkout); signed-in users get the "How ordering works" dialog carrying
the escrow trust copy, with an honest note that online checkout is being
connected. Step 8 replaces the dialog with the real flow.
**Why:** no 404s, no dead buttons, no fake checkout; the trust copy is
spec-mandated anyway (Section 6), and the session probe is client-side so
the page stays ISR-cacheable.

## D-031 · Step 7 · `Favorite` model (additive; flagged per rule 3)
**Decision:** spec 3.3 mandates "Save/favorite tailors and listings" and
Section 2 routes `/account/saved`, but the Section 4 sketch has no
favourite table. Added `Favorite` (userId + tailorId/listingId, unique
per user per target, cascading deletes) following the D-021/D-026
precedent for spec-mandated sketch gaps. Toggle is a server action with
session + public-visibility checks (ACTIVE tailor, active listing) so
favourites can't probe hidden rows; `revalidatePath("/account/saved")`
keeps the list fresh.
**Why:** the feature needs persistence across devices (the heart on a
card is cross-device by nature), unlike recently-viewed (D-035).

## D-032 · Step 7 · Search engine: JS scoring on the SQLite target
**Decision:** the spec assumes Postgres FTS + trigram; on SQLite
(D-001) the engine fetches the ACTIVE catalogue in one query and scores
in JS. Keyword matching has two regimes by query length: ≤ 4 chars uses
substring containment (exactly the documented LIKE baseline; trigram
Jaccard at that length matches "ank"→"and" at 0.33 and returns
everyone), ≥ 5 chars uses best-of whole-string/word trigram similarity
≥ 0.28 (typo tolerance: "ankra"→"ankara"). Field weights (name 3,
service 2, category 1.5, bio 0.75) affect RANKING only — the match
threshold applies to the raw score, after a weighted 0.125 name
similarity let "wedding" match every tailor. Relevance sort blends
text, rating, on-time rate, response time, recency and distance per
spec 5. Graduation path stays: swap to Postgres FTS/trigram when the
catalogue outgrows a few thousand listings.
**Why:** keeps the deployment target honest while delivering the spec's
discovery behaviour; both regimes verified against the seed catalogue.

## D-033 · Step 7 · Save-state hydration on cached pages
**Decision:** dynamic pages (/search, /account/saved) pass favourite
state down from the server (one batched query for the visible cards).
ISR pages (home, storefront, service) render `SaveButton` with
`autoHydrate`: it self-fetches `/api/favorites?kind=&id=` once on
mount, since the server render can't know the session without
de-caching. One tiny request per button; a batch endpoint is the
documented scale-up point if grids grow past ~12 cards.
**Why:** correct state on every surface without giving up ISR on the
public catalogue.

## D-034 · Step 7 · "Load more" grows `?show=` (not page slices)
**Decision:** the spec's marketplace pattern is "infinite scroll with
'load more' fallback". /search renders the first 12 and "Show more"
navigates with `?show=N+12`; the server takes `offset 0, take show`, so
the page always renders everything up to N and the back button never
lands mid-slice. Capped at 48 (engine max) — pagination UI beyond that
waits for a real catalogue.
**Why:** simplest correct behaviour at demo scale; no client-side
append complexity, no lost results on back-navigation.

## D-035 · Step 7 · Recently viewed lives in localStorage
**Decision:** "recently viewed" (spec 3.3) is stored client-side only
(max 8, deduped, recorded by a `RecordView` mount on storefront/service
pages, rendered as a homepage strip after mount so there is no
hydration mismatch). Favourites are the cross-device shortlist (D-031).
**Why:** a browsing convenience shouldn't cost DB writes, sessions on
cached pages, or ISR invalidation.

## D-036 · Step 8 · Cart is a cookie of references, grouped per tailor at read time
**Decision:** the cart lives in an httpOnly cookie holding only item
references (listing/package/add-on ids, qty, fabric source, notes —
20 lines, qty ≤ 20). Prices, availability, fulfilment options and
measurement requirements are recomputed from live rows on every
`/cart`, `/checkout` and `placeOrderAction` pass
(`src/lib/cart.ts#getCartView`). Per-tailor separation (spec Section 2)
is a read-time grouping, not separate cookies.
**Why:** a tampered cookie can at worst reference rows it can already
see publicly — it can never invent a price or reach another user's
data. A cookie (not a userId-keyed Cart table, which the Section 4
sketch omits) also carries anonymous carts across sign-in, which is
exactly the spec 3.1 flow. Client-safe constants live in
`src/lib/cart-shared.ts` so browser bundles never pull `next/headers`.

## D-037 · Step 8 · Measurements store canonical centimetres; `unit` is a display preference
**Decision:** `MeasurementProfile.data` and the order's
`measurementSnapshot` always store centimetres (≤ 1 decimal). The
profile's `unit` records the preferred display unit; the cm/in toggle
converts for display only (in = cm/2.54 at 2 decimals). Text-kind
fields (garment type, damage details, age) are order-scoped answers,
never profile fields — `age` is text-kind so a Kids order never hits
the 20–300 cm length validation.
**Why:** spec Section 9 demands "lossless conversion" — because the
canonical cm value is never overwritten by a converted display value,
repeated toggling cannot accumulate error (verified: 64 → 25.2 → 64).

## D-038 · Step 8 · `OrderItem.addonsSnapshot` freezes selected add-ons
**Decision:** additive Json column on OrderItem holding
`[{id, name, priceMinor}]` at placement time. `priceMinor` stays the
package/base price and add-ons ride separately, so line totals are
`priceMinor + Σ addonsSnapshot × quantity`.
**Why:** the Section 4 sketch has no order-side add-on link, but the
tailor's order view must stay honest if the listing's add-ons are
edited or deleted later. A frozen snapshot beats a join table here
(same reasoning as the measurement snapshot; flagged per the D-021/
D-031 additive precedent).

## D-039 · Step 8 · Delivery fee is ₦0 at placement, confirmed by the tailor at acceptance
**Decision:** `deliveryFeeMinor` starts at 0; the checkout says "fee
confirmed by the tailor when accepting", and the order page repeats
it. Total due to escrow = subtotal.
**Why:** spec 3.10 says the fee is "set by tailor or computed from
distance" — no fee source exists on Listing/TailorProfile in the
sketch, and inventing one is a payments-scale decision. The acceptance
flow (Step 10) is the natural place for the tailor to confirm it
before the customer pays (Step 9).

## D-040 · Step 8 · Checkout lands the order as REQUESTED; payment waits for acceptance
**Decision:** placing an order creates Order (status REQUESTED) +
items + first OrderEvent + audit row and shows the confirmation page
with the escrow timeline ("pay once the tailor accepts"). No payment
rows or ledger entries are created. Checkout progress persists in
sessionStorage per tailor; the server re-validates everything at
placement regardless.
**Why:** spec 3.5/3.6 put payment at acceptance, after the tailor
confirms — and payments are build-order Step 9. This keeps Step 8
shippable end to end without stub payment UI that lies.

---

## D-041 · Step 9 · Payment provider interface with a dev simulator; Paystack activates via env
**Decision:** `PaymentProvider` interface (initializePayment /
verifyPayment) mirrors the SmsProvider pattern from Step 4. With
`PAYSTACK_SECRET_KEY` set, `PaystackProvider` does hosted-checkout
initialize + verify against the real API; otherwise
`DevPaymentProvider` serves a clearly-labelled `/dev/pay` simulator
that signs a Paystack-shaped webhook SERVER-side and POSTs it to the
real endpoint — exercising the identical signature-verify →
idempotency → ledger path. The sim route 404s once keys exist, so
simulated money can never move in a production-shaped config.
**Why:** no Paystack keys exist in this environment (approved 2B);
the honest-dev pattern keeps the whole escrow flow demonstrable and
swaps to real Paystack with zero code changes.

## D-042 · Step 9 · Ledger accounts: CASH / ESCROW / PLATFORM_FEE / TAILOR_AVAILABLE
**Decision:** added `CASH` to the TS `LedgerAccount` union (schema
stays String-typed per D-004). Deposit journals DR CASH / CR ESCROW;
release journals DR ESCROW / CR PLATFORM_FEE + CR TAILOR_AVAILABLE;
full refund journals DR ESCROW / CR CASH. `postJournal` refuses
unbalanced, two-sided, zero, or non-integer lines BEFORE any insert.
TAILOR_PENDING / PAYOUTS / REFUNDS join when payouts and dispute
refunds land (Steps 13/14).
**Why:** the sketch listed example accounts without a chart; this is
the minimal set where every naira is traceable (spec 3.6: "no editing
of rows, only reversing entries" — only `create` is ever called).

## D-043 · Step 9 · Pay CTA enabled on REQUESTED orders (tightened in Step 10)
**Decision:** payment is offered while the order is
REQUESTED/QUOTED/ACCEPTED (approved 2A). Money safety is unaffected:
funds go to the platform escrow account, never the tailor; a decline
or cancel runs the refund path. Step 10 tightens the gate to
ACCEPTED-only when the accept/decline lifecycle exists.
**Why:** spec 3.6 says "customer pays at order acceptance", but the
accept flow is Step 10 — keeping Step 9 demonstrable end-to-end beat
a locked CTA with a lying "coming soon" label.

## D-044 · Step 9 · Webhook idempotency is two-level: reference + order
**Decision:** every initiation mints a fresh unique reference
(Paystack rejects duplicates on initialize). The webhook flips
PENDING → SUCCESS with a conditional `updateMany` inside one
transaction (concurrent duplicates: the loser no-ops), then an
ORDER-level guard checks for a prior SUCCESS escrow deposit — a
second deposit is recorded + audit-flagged for refund but never
double-posts the journal or rewinds the order status. Amount
mismatches are flagged with no posting; forged signatures get 401
with zero state change.
**Why:** spec 13/16: "payment webhooks verified by signature;
idempotent processing" and "the ledger always balances". The
duplicate-deposit path (customer completes two checkouts for one
order) is real provider behaviour and must not corrupt the ledger.

## D-045 · Step 9 · Commission: env default + per-tailor override, frozen at release
**Decision (approved 1A):** `DEFAULT_COMMISSION_BPS` (default 1000 =
10%) env var; `TailorProfile.commissionBps` overrides per tailor;
capped 0–5000 bps. The fee is computed and frozen onto
`Order.platformFeeMinor` at RELEASE time, not at deposit — the
deposit journals the full amount into ESCROW.
**Why:** the spec sketch has per-tailor `commissionBps` plus a
"platform default" but never says where the default lives; an env
var avoids a PlatformSetting table for a launch-scale constant
(D-003 deliberately deferred this).

---

## D-046 · Step 10 · Delivery fee is confirmed by the tailor at acceptance, only while unpaid
**Decision:** accepting a REQUESTED order takes an optional
`deliveryFeeMinor` (0–₦50,000 ceiling) and a due date; `totalMinor`
becomes `subtotal + fee`. The fee can only be set while NO successful
escrow deposit exists — a paid order keeps fee 0 (never retro-charge).
Counter-offers carry the fee inside `Quote.amountMinor` (the proposed
total); accepting the quote re-derives `fee = quote − subtotal`.
**Why:** closes D-039's open thread exactly where it predicted the
decision belongs (the acceptance flow). The webhook's deposit check runs
against `totalMinor` as of payment time, so fee and total move together
in one conditional update.

## D-047 · Step 10 · Cancelling a paid order moves the ledger now; the provider transfer lands with Step 14
**Decision:** the cancellation matrix v1: unpaid
REQUESTED/QUOTED/ACCEPTED → CANCELLED (either side); PAID_ESCROW →
REFUNDED via `refundPaidOrder` (full escrow out, DR ESCROW / CR CASH);
IN_PROGRESS+ → dispute path only (Step 14). The provider-side refund
TRANSFER (Paystack Refunds API) is not wired — the ledger + status move
now and the money movement tooling arrives with disputes.
**Why:** with the dev provider there is no real money to move; the
ledger is the internal source of truth and stays honest either way.
Real-key launch must wire the transfer before Step 14 ships (flagged in
the open questions).

## D-048 · Step 10 · Delivery confirmation code is a stateless per-order HMAC
**Decision:** the 6-digit code (spec 3.10 "customer confirmation code")
is `HMAC-SHA256(DELIVERY_CODE_SECRET-derived key, order id)` → first 32
bits mod 10^6 — deterministic per order, verified timing-safe at the
tailor's "mark delivered" action for TAILOR_DELIVERY hand-overs.
DROPOFF/PICKUP hand-overs mark delivery directly (the customer is
physically at the shop).
**Why:** zero schema, zero storage, zero expiry bookkeeping; the code
re-derives on both sides (customer page displays, tailor action
verifies). Falls back to NEXTAUTH_SECRET when the dedicated env is
unset — same derivation discipline as the KYC URL signer (D-022).

## D-049 · Step 10 · Both time rules live in one guarded cron route; audits run as a system service user
**Decision:** `/api/cron/order-sweeps` (Bearer CRON_SECRET, timing-safe,
401 without it) runs both sweeps: DELIVERED past `autoReleaseAt` →
complete + release (spec default 72h, `AUTORELEASE_HOURS`), and
REQUESTED/QUOTED older than `ORDER_SLA_HOURS` (default 24) → CANCELLED
with an expiry event. Each order commits in its own transaction. Audit
rows are written by a dedicated `system@etailor.internal` service user
(created on first run) because `AuditLog.actorId` is a FK to User.
`scripts/run-sweeps.ts` is the dev/cron runner; the production schedule
is a Step 17 deploy task.
**Why:** one secret, one route, one schedule to monitor; per-order
transactions keep a single bad row from poisoning the sweep; the FK
constraint means a fake "system" actor id would silently drop audit
rows — a real service user is the honest fix.

## D-050 · Step 10 · Milestone photos are order-scoped signed URLs; approvals fold into fitting rounds
**Decision:** new `milestone` upload kind (images, 8MB, tailor-only
uploads). Reads go through `/api/files/milestone/[name]?exp&sig` — the
same HMAC-signed-URL construction as KYC but with its own domain label
(`milestone-url-signing:v1`, 30-min TTL), minted only by pages that
already proved order membership. Milestone rows are display-only; the
customer's approve/comment loop is the READY_FOR_FITTING ⇄ ADJUSTMENTS
fitting rounds, with included rounds = MAX(`revisionsIncluded`) across
the order's listings and used rounds counted from ADJUSTMENTS events.
**Why:** progress photos are two-party content (spec 3.5), so they get
KYC-grade access control without the admin-only gate; per-milestone
approval buttons would duplicate the fitting loop the spec also
mandates — one approval mechanism keeps the timeline legible. MAX (not
MIN) across listings so a multi-item order never tells a customer they
ran out of rounds a listing promised.

---

## D-051 · Step 11 · Realtime is SSE over an in-process bus — no Pusher/Redis at launch
**Decision:** a plain in-process pub/sub (`src/lib/events.ts`, channel =
userId, Map on globalThis) + one `GET /api/events` SSE stream per signed-in
session (25s heartbeat, `retry: 3000` reconnect hint, named events). The
client (`src/lib/live-client.ts`) keeps ONE EventSource per tab behind a
subscriber registry (browsers cap same-domain SSE), and turns the server's
second `ready` event into a synthetic `reconnect` so consumers refetch
what they missed — no server-side replay buffer.
**Why:** the launch target is a single self-hosted instance (D-001), so
an external realtime service is cost + a second failure domain for zero
launch-scale benefit. The bus surface is three functions
(`subscribe`/`publish`/`connectionCount`); swapping in Redis pub/sub for
multi-instance is a one-file change. Typing indicators are pure SSE (4s
client expiry) and never persisted.

## D-052 · Step 11 · Chat membership is structural; order chats are unique-keyed, inquiries get-or-create
**Decision:** every chat query requires the caller to be the
conversation's customer or its tailor in the WHERE clause (the Step 10
ownership discipline). Order conversations are created lazily — a
"Start the order chat" button, never on page views — and are
race-safe via the `Conversation.orderId` unique (read-first
get-or-create). Listing inquiries (customerId + listingId + no order)
are get-or-create best-effort; there is no composite unique on the
nullable triple, so a rare duplicate thread is possible under
concurrent creates on Postgres (benign; SQLite's single writer makes
it impossible in dev).
**Why:** chats leak order/milestone/photo context, so they need the
same trust boundary as orders; lazy creation keeps Conversation rows
meaningful (a thread exists because someone wanted to talk) and makes
page GETs side-effect free.

## D-053 · Step 11 · The bell always rings: in-app rows are not preference-gated; message-received never writes one
**Decision:** in-app Notification rows are ALWAYS written for order
events — the bell is core UX, not a subscribable channel. Preferences
(spec 3.11 "per event type") are a v1 matrix of two channels (email,
SMS) × three categories (orders, messages, money) on
`User.notificationPrefs` (nullable Json; defaults: email orders+money,
messages off; SMS all off). `message.received` writes NO bell row — the
live Messages badge is the in-app signal — and only fans out to
email/SMS per prefs.
**Why:** letting users mute the bell fragments the order state machine's
"every status change notifies" contract (spec 3.5); a 2×3 matrix is
honest to "per event type" at v1 scale without a 16-toggle settings
page. Chat already has a dedicated live surface, so a second bell entry
per message would double-count.

## D-054 · Step 11 · Off-platform leakage: nudge in pre-payment chat only, audit always
**Decision:** regex battery (NG mobiles incl. spaced forms, +234/intl
numbers, emails, http/www links — evaluated email → link → phone so a
wa.me URL reports as a link) runs on SEND, only while the conversation
is pre-payment (listing inquiries always; order chats until
PAID_ESCROW). The message still sends; the sender sees a calm,
non-accusatory banner (spec 3.7 wording), and an AuditLog row
(`chat.leakage_suspected`, with kind + order status) feeds the Step 15
fraud pass. False negatives are preferred over false positives: bare
domains, prices, order numbers never trigger.
**Why:** blocking would just move the conversation to WhatsApp
unlogged; the goal is friction + a paper trail. Paid threads are exempt
because couriers/contact handover are legitimate post-escrow.

## D-055 · Step 11 · Read receipts are one conditional flip; the reader's own badge listens to the echo
**Decision:** `markRead` is a conditional `updateMany` (counterparty's
unread rows → now) — concurrent reads race safely and re-reads no-op.
The published `read` event carries the flipped `count` and goes to BOTH
parties: the counterparty's ticks flip (single → double check), and the
reader's own header badge decrements — opening a thread clears its
messages from the badge without a refetch.
**Why:** one event, two consumers, no polling; the count-in-payload
keeps the badge exact under multi-tab use.

## D-056 · Post-Step-11 · Spotify-inspired re-skin (user-directed)
**Decision:** replaced the spec Section 6 warm/terracotta palette and the
Fraunces display serif with a Spotify-inspired system, per the user's
explicit request to take colour + typography inspiration from spotify.com
and redesign the UI:
- **Palette:** neutral gray surfaces (`#f6f7f6`/`#ffffff`/`#ececec` light;
  `#121212`/`#181818`/`#242424` dark) with the signature green brand
  (`#1db954` light / `#1ed760` dark) paired with **black** contrast text
  everywhere (8.6:1+). Dark-mode semantics are now vivid with black
  foregrounds (`#ffc53d` warning, `#ff5b66` danger, `#5ba4ff` info) —
  the old tokens never overrode success/warning/danger/info for dark,
  leaving light-mode colors on near-black surfaces.
- **Typography:** Figtree (closest free match to Spotify's proprietary
  Circular; variable 300–900) replaces Fraunces + Geist for body AND
  display; Geist Mono kept for `font-mono`. Display scale is larger and
  tighter (-0.03em at display); weight contrast (bold sans headings over
  regular body) replaces serif-vs-sans contrast.
- **Shape:** buttons + badges are pills; radii tightened 8/12/20/24 →
  6/10/14/18; shadows re-tinted neutral black.
- **Slot surgery (fixes latent bugs):** the shadcn `accent` slot was
  mapped to `surface-2` (gray) while ~100 call sites used `*-accent`
  utilities as the BRAND color — focus rings, "View all" links, timeline
  steps, active package chips, the tailor avatar initials and the
  customer's own chat bubble all silently rendered gray (own vs other
  chat bubbles were literally identical). Now `--color-accent` = brand
  green; hover/highlight conventions (`focus:bg-accent`, menu
  `data-[highlighted]`, ghost hovers) moved to a new `surface-hover`
  token (`#e4e4e4`/`#2f2f2f`) via `scripts/reskin-sweep.py` (108
  substitutions, 41 files). Selection states (toggle ON, calendar
  selected day, active chips) intentionally stay brand green.
- **AA compliance:** bright green text on white is 2.9:1 (Spotify
  themselves avoid it), so brand-colored TEXT/icons use a dedicated
  `--color-accent-text` token: `#148a08` (Spotify's darker green, 4.5:1)
  in light, `#1ed760` in dark. Missing `--color-accent-contrast` mapping
  added (its utilities were dead classes).
- **Untouched:** the entire motion system (Sections 7–12 primitives,
  easings, all verified behaviour), all logic, schema, routes.
**Why:** the user directed the visual refresh after approving Step 11;
the token-driven architecture made it a ~6-file core change plus one
mechanical sweep, and the slot audit surfaced and fixed real
contrast/legibility defects rather than just re-colouring them.

---

### Open questions for later steps
- **Order-reference images (Step 10/11):** `OrderItem.refImages` ships
  as `[]` — the direct-purchase checkout collects notes + fabric
  source. Step 11's order chat now gives those photos a natural home
  (chat attachments are order-scoped), so the remaining question is
  whether the tailor workspace ALSO surfaces a dedicated reference-photo
  strip from `refImages`, or chat alone is the v1 answer. Custom-request
  flow (spec 3.5) will settle it.
- **Message reporting/blocking + upload moderation (spec 3.7/13,
  Step 15):** the leakage audit trail exists (`chat.leakage_suspected`);
  the report/block UI and image content moderation land with the admin
  console that consumes them.
- **Chat virtualization (spec 10, launch hardening):** history pages 50
  at a time via "Load older"; true virtualization (e.g. virtua/react-virt
  on the message list) is deferred until real volume exists.
- **Realtime under multi-instance (D-051):** the in-process bus is
  single-instance by design; when horizontal scaling lands, swap
  `src/lib/events.ts` for Redis pub/sub (same function surface) and
  sticky sessions or a per-user fanout topic.
- **Production email (D-053, launch):** Resend is wired behind the
  provider pattern with a dev logger; set `EMAIL_PROVIDER=resend` +
  `RESEND_API_KEY` + a verified `EMAIL_FROM` domain before launch.
  HTML templates for the six key events are a nice-to-have after that.
- **Order-placement rate limiting (launch hardening):** `placeOrder`
  is session-gated and re-validates everything, but has no per-user
  rate limit — spec 13 doesn't list it. Revisit with the fraud-signal
  pass.
- **Default address after deletion:** deleting the default address
  leaves the book without one (no auto-reassign) — the UI offers
  "Make default" on the remaining cards. Fine at demo scale; revisit
  if it confuses users.
- **Admin-initiated refunds outside disputes (Step 15):** the
  cancellation matrix's "in progress → tailor/admin decision" row has
  no non-dispute admin path yet — an admin who wants to refund an
  in-progress order today must ask the customer to open a dispute.
  The Step 15 orders console gets a refund action reusing
  `refundPaidOrder` (D-073 already parameterised `from`).
- **Orphaned upload cleanup (launch hardening):** files uploaded but never
  submitted (abandoned wizard sessions) accumulate in `uploads/`
  (portfolio, listing, kyc, milestone, chat, review, dispute). Queue a
  sweeper that deletes files older than N days not referenced by any
  PortfolioItem/Listing.media/KycSubmission/Milestone.photos/
  Message.attachments/Review.photos/DisputeMessage.photos row. Milestone
  and chat uploads make this slightly more urgent — the E2Es left
  unreferenced probe photos.
- **Review photos moderation queue (Step 15):** review photos render
  publicly immediately (public bucket, D-058) and `Review.approved`
  exists in the schema but nothing sets it false yet. Step 15's review
  moderation should gain: a report/flag path on storefront reviews, an
  admin unapprove action (approved=false hides the review AND removes it
  from the rating aggregate — the recompute already filters on approved),
  and the orphaned-upload sweeper should learn the `review` kind.
- **Seed review dates are timeline-based, not recency-based (cosmetic):**
  seeded review createdAt derives from each order's due-date chain, so
  long-turnaround fixtures (e.g. a 45-day gown "placed" 95 days ago)
  produce review dates in the near future — newest-first lists can show
  seeded cards above same-day E2E reviews. Cosmetic only; ordering is
  still strictly by createdAt. If it bothers the demo, backdate
  completedAt in the seed loop by (daysAgo turnaround days).
- **Listing blackout dates (spec 3.2):** capacity control is enforced at
  acceptance (Step 10 — active jobs ≥ `maxConcurrentJobs` blocks accept),
  but blackout dates have no UI yet; natural home is the
  `/studio/calendar` route ("workload, capacity, days off"), which the
  build order doesn't assign to a numbered step — fold into a later
  hardening pass, stored as a Json date-list on TailorProfile.
- **Production SMS provider (Step 4 → launch):** Termii is wired behind
  `SmsProvider` and dev-mode delivery is active. Before launch: create the
  account, set `SMS_PROVIDER=termii` + `TERMII_API_KEY` (+ sender ID), and
  decide if email/Google sign-in is wanted (providers array is the only
  touch point). Bot protection beyond rate limiting (e.g. captcha on the
  OTP request) is also open — Section 13 mentions it.
- **Step 9 (payments) — resolved:** commission default lives in
  `DEFAULT_COMMISSION_BPS` (approved 1A); provider design approved with a
  dev simulator until Paystack keys arrive (approved 2B). **Still open:**
  Paystack test keys — when supplied, set PAYSTACK_SECRET_KEY (+ public)
  and run `bun scripts/verify-banks.ts` to check Step 5's static bank
  list against the live /bank endpoint (codes must match for transfer
  recipients, Step 13).
- **Provider-side refund transfer (D-047, real-keys launch):** the ledger
  and status move on cancellation today; the Paystack Refunds API call
  that actually returns money to the customer's card lands with Step 14
  (disputes). Before real keys go live, a cancelled-and-refunded order
  must trigger that transfer or the reconciliation job (Step 17) will
  flag the gap.
- **Production cron schedule for the sweeps (D-049, Step 17):** the
  route + `scripts/run-sweeps.ts` exist; the server-side schedule
  (system cron / Vercel Cron) is a deploy-time task with monitoring.
- **Category-page structured data (SEO hardening):** storefronts and
  services ship JSON-LD (Step 6); `/categories/[slug]` pages don't yet —
  a `CollectionPage`/`ItemList` schema is the natural follow-up when the
  SEO pass (build-order Step 16) lands. No Redis-dependent feature has
  been built so far; any later step that assumes Redis gets revisited
  when it lands.

## D-057 · Step 12 · Performance metrics: one recompute engine, median response time, judge-on-delivery
**Decision:** all six trust metrics (ratingAvg, ratingCount, completionRate,
onTimeRate, responseMinutesAvg, disputeRate) are denormalised on
TailorProfile and recomputed from source rows by ONE function
(`src/lib/performance.ts`), called inside the caller's transaction at every
transition that can move a number: review submit, tailor
accept/counter-offer/decline, delivery, completion (confirm + auto-release),
refund, cancellation, SLA expiry. Choices that shape the numbers:
- **median** response minutes (not mean) — one ignored request can't wreck
  a small tailor, a burst of fast replies can't fake it;
- response time = the tailor's FIRST action of any kind on an order
  (quote/accept/decline); unanswered requests never contribute a sample —
  they punish completion rate instead, which is the honest place;
- on-time is judged at the DELIVERED event vs dueDate (not completion,
  which can lag on the customer); rows without a DELIVERED event are
  excluded from the denominator entirely — never guessed;
- completion = COMPLETED ÷ (COMPLETED+CANCELLED+REFUNDED), open and
  disputed orders invisible; dispute = disputes ÷ paid orders (0 until
  Step 14, code path ready);
- null ≠ 0: with no sample a metric is null ("no data yet"), never a
  scary 0% .
**Why:** the spec (3.8) names exactly these four metrics; recomputing from
source inside the same transaction means the numbers can never drift from
the data, and no cron is needed to keep them fresh.

## D-058 · Step 12 · Reviews: structural eligibility, no edits, editable reply
**Decision:** only customers with a COMPLETED order can review (spec 3.8)
— enforced STRUCTURALLY: "mine + COMPLETED + no review yet" lives in the
WHERE clause of the query that finds the order, and Review.orderId is
@unique so even a double-submit race collapses into P2002 → honest error.
Overall + 4 sub-scores (fit/quality/communication/timeliness), body
10–2000 chars, up to 4 photos (public `/api/files/review/…` bucket —
storefront content, unsigned like portfolio). No customer edit/delete —
reviews are the trust fabric and moderation belongs to admin (Step 15).
The tailor reply is ONE slot, editable after posting (typos in your
livelihood shouldn't be permanent); the customer is notified on the FIRST
post only, edits are silent. Photos validate against the minted-name
regex before a Review row references them.

## D-059 · Step 12 · Poor performance: warning → suspension ladder as sweep #4
**Decision:** spec 3.8's "poor performance triggers warnings, then
suspension" is a fourth sweep in the existing guarded
`/api/cron/order-sweeps` (same Bearer CRON_SECRET, system audit actor):
ACTIVE tailors breaching thresholds (env-tunable, defaults: completion
< 0.7, on-time < 0.6, disputes > 0.15, rating < 3.0 with ≥ 5 reviews;
nothing judged below 5 terminal orders) get ONE warning (notification +
audit + perfState.ladder=WARNED); still breaching after
PERF_SUSPEND_AFTER_DAYS (default 7) → SUSPENDED — drops from search,
storefront 404s (ISR evicted), placeOrder already refused non-ACTIVE
tailors since Step 8. Recovered metrics clear the warning with a friendly
notification. Un-suspension is an admin action (Step 15 console).
**Why:** reusing the existing cron route + system actor keeps one guarded
entry point, and the ladder state lives on TailorProfile.perfState (Json)
— no new tables.

## D-060 · Step 12 · Seed grows real order history; metrics derive, never display hardcode
**Decision:** the seed now creates 22 historical orders (20 COMPLETED
with payments, balanced ledger journals and full event chains; 1 declined;
1 refunded pre-work) + 20 reviews + 3 tailor replies, and then runs the
SAME recomputeTailorMetrics engine production uses (via a relative-import
invocation on the app db client, after the seed client disconnects —
sequential, no SQLite lock contention). The hardcoded
ratingAvg/ratingCount/onTimeRate/responseMinutesAvg display values are
removed from the tailor fixtures. Three plain CUSTOMER users (Bisi,
Kelechi, Halima) author reviews so storefronts show varied real names.
**Why:** metrics that production recomputes must be seeded by the same
math or the demo lies about the mechanism; the search badges
(TOP_RATED/FAST_RESPONDER) now derive from data too.

## D-061 · Step 12 · Star rating input: native radios, instant fill, transform-only press scale
**Decision:** spec Section 9's rating-input motion rules ("press scale;
keyboard arrow navigation, no animation on keyboard changes") map to: real
radio inputs (sr-only) inside fieldset+legend+radiogroup — arrows move and
check natively, screen readers announce "n of 5" — with the star labels
swapping fill via an INSTANT class change (no color transition in any
modality) and press scale carried by `transition-transform` only
(160ms, transform property only — never transition-all). Focus ring rides
the global :focus-visible style via peer selectors.

## D-062 · Step 12 · Escalation notifications are a new event family, orders-category
**Decision:** four new NotifyEventType values — review.received,
review.reply_posted, performance.warning, performance.suspended — all
categorised "orders" for the prefs matrix (email on by default, SMS off).
The recovery notice reuses performance.warning with positive copy rather
than inventing a fifth type. Suspension notices point at /studio/reviews
where the numbers live.

## D-063 · Step 13 · Payout provider interface; bank save resolves + creates the transfer recipient
**Decision:** `src/lib/payouts.ts` defines a `PayoutProvider` (resolveAccountName /
createTransferRecipient / initiateTransfer) with a Paystack Transfers implementation
and a key-less Dev simulator, switched by the SAME `PAYSTACK_SECRET_KEY` presence
check as the payment side (zero code changes to go live; the simulator 404s under
real keys). The onboarding bank step (and the new earnings-page bank updater) now
calls resolve → name-match check (every typed word must appear in the bank's
record; dev mode honestly returns null and skips the check instead of lying) →
createTransferRecipient, storing ONLY `providerRecipientCode` + last4 — the full
account number still never touches the database (D-025 thread closed). The bank
action stays writable for ACTIVE/SUSPENDED studios too: tailors switch banks in
real life, and a terminally failed payout needs a recovery path. Paystack's
duplicate-reference rejection maps to `DuplicateTransferError` — a crash between
the provider call and our status flip is treated as "in flight", never reversed.

## D-064 · Step 13 · Two-phase payout accounting in the shared ledger
**Decision:** payouts are journal'd like everything else, in two phases:
request reserves (DR TAILOR_AVAILABLE / CR PAYOUTS), transfer.success settles
(DR PAYOUTS / CR CASH), transfer.failed reverses the reservation exactly
(DR PAYOUTS / CR TAILOR_AVAILABLE), transfer.reversed on a settled payout claws
back net (DR CASH / CR TAILOR_AVAILABLE). Every status flip is a conditional
`updateMany` keyed on the expected current status, so replayed or concurrent
webhooks can never double-post. `TAILOR_PENDING` stays unused — escrow-held
money is already visible per-tailor through the ESCROW account attribution,
so a second "pending earnings" account would double-count it.

## D-065 · Step 13 · Per-tailor balances derived by attribution, not by account columns
**Decision:** ledger accounts stay GLOBAL strings; a tailor's balances are the
aggregates of lines attributed through their references — earnings lines carry
`orderId` → `order.tailorId`, payout lines carry `payoutId` → `payout.tailorId`.
`tailorAvailableMinor` / `tailorInFlightMinor` / `tailorPendingEscrowMinor` /
`tailorLifetimeEarnedMinor` are the ONLY read path (earnings page, dashboard
card, sweeps and the seed all call them). Zero schema change, append-only
history untouched, and the balance re-read inside the creation transaction
makes "available" unable to go negative under concurrent requests (SQLite
serializes writers).

## D-066 · Step 13 · createPayout owns the invariant bundle; crash safety via stuck sweep
**Decision:** one function enforces every guard in a single transaction it owns:
live studio (DRAFT/REJECTED never went live; SUSPENDED still owns their money),
bank + recipient code present, integer amount ≥ `PAYOUT_MIN_NAIRA` (default
₦5,000) and ≤ available (re-read inside the tx), and AT MOST ONE in-flight
payout per tailor (PENDING or PROCESSING — the anti-double-payment rule).
Provider calls happen AFTER the commit; a PENDING row whose process died
between reservation and the provider call is re-driven by the stuck sweep with
the SAME reference (idempotent at the provider via DuplicateTransferError).

## D-067 · Step 13 · Payout sweep route: weekly auto, backoff retry, stuck recovery
**Decision:** `/api/cron/payout-sweep` (own route so payout cadence can differ
from order sweeps; same timing-safe Bearer CRON_SECRET + system audit actor as
D-049) runs three isolated passes: (A) weekly auto-payout — ACTIVE + banked +
no in-flight + available ≥ min + last payout older than `PAYOUT_WEEKLY_DAYS`
(default 6) → pay the FULL balance, `PAYOUT_AUTO=false` disables; (B) FAILED
payouts with attempts left, past an exponential backoff (2^attempts hours,
≤ 24h, `PAYOUT_RETRY_MAX` default 3) → re-arm + re-drive; terminal failures
alert EVERY admin user (money category notification) and tell the tailor to fix
their bank details; (C) crash-stuck PENDING older than `PAYOUT_STUCK_MINUTES`
(default 30) → re-drive. `scripts/run-sweeps.ts` now takes `all | orders |
payout`.

## D-068 · Step 13 · Payout webhook: same safety ladder as charges; /dev/payout simulator
**Decision:** `POST /api/webhooks/payouts` mirrors the charge webhook:
timing-safe HMAC-SHA512 against `x-paystack-signature` (shared secret), our
transfer reference matched on `Payout.providerRef` (unique), amount equality
enforced (mismatch → audit-flagged, no state change), unknown references
acknowledged-but-ignored, conditional flips make replays no-ops, processing
errors 500 so the provider retries. `/dev/payout` lists in-flight/reserved/
failed payouts with Settle / Fail / Reverse buttons that POST a signed webhook
to the REAL endpoint — same honest-dev pattern as /dev/pay, 404 under real keys.

## D-069 · Step 13 · Earnings page: ledger-derived numbers, hold-to-confirm first payout to a bank, statements + CSV
**Decision:** `/studio/earnings` renders four balance cards, a 6-month net
earnings chart (pure CSS bars, no entry animation), payout history with bank
snapshots and status chips, and a monthly statement (chronological earnings +
payouts, fee/net/paid-out totals, month navigation bounded by the app epoch,
CSV download through a tailor-scoped route — another studio's month is a 404).
The FIRST payout to a bank that has never received one uses the spec §8
HoldToConfirmButton (2s hold); subsequent payouts are one click. The studio
dashboard gains a live earnings card (available + in-flight) linking here.
`payout.sent` / `payout.failed` join the notification catalog (money category).

## D-070 · Step 13 · Seed history + customer receipts; no admin approval gate this step
**Decision:** the seed gives each ACTIVE tailor 1–2 fully-settled PAID payouts
(complete two-phase journals, amounts derived from the SAME attribution helper
so a tailor can never be overdrawn), backdates ALL order journals to their
order events (the chart and statements show real months, not a "now" blob), and
Amaka's withdrawals are snapshotted to a previous UBA account — keeping her
current GTBank payout-free so the hold-to-confirm flow has a live demo state.
Customers get a "Receipt" card on paid orders (items, totals, payment reference)
with a Print button: a `print-receipt` body class + print stylesheet prints ONLY
the receipt card, black-on-white, buttons hidden. Admin payout console
(approve/retry/export, spec 3.12) is deferred to Step 15 — recorded as an open
thread; on-demand + weekly auto payouts make a manual gate optional at launch
scale. Also recorded: Prisma's SQLite connector stores DateTime as INTEGER
epoch-ms — TEXT writes (ISO or space format) read back fine but silently never
match the engine's numeric lt/gt filters (found while testing the sweep;
backdating in tests must bind numbers).

## D-071 · Step 14 · DisputeMessage: the evidence thread is its own append-only table
**Decision:** the Section 4 sketch's single `reason` + `evidence` array cannot
hold "tailor responds; both can add evidence" (spec 3.9), so disputes get an
additive spec-mandated table (D-031 precedent): `DisputeMessage(disputeId,
authorId, role, body?, photos Json, createdAt)`, append-only exactly like
OrderEvent — rows are never edited or deleted. The Dispute itself gains one
nullable column (`resolvedAt`) so the ruling timestamp survives next to
`resolvedBy`. `role` is derived + stored at insert (CUSTOMER | TAILOR | ADMIN —
admin reserved for platform notes; the ruling note lands in the thread as the
timeline's natural end). Threads close on resolve: `addDisputeMessage` refuses
after RESOLVED, but the rows live forever as the record the ruling was made
from.

## D-072 · Step 14 · Dispute window = the five paid-work DISPUTED edges; AUTORELEASE_HOURS is the knob
**Decision:** a dispute may be opened from exactly the five statuses the Step 10
transition table pre-declared (IN_PROGRESS / READY_FOR_FITTING / ADJUSTMENTS /
READY_FOR_DELIVERY / DELIVERED) — paid-work states through delivery, not
strictly "after delivery" (spec 3.9), because the cancellation matrix (Section
5) also routes in-progress conflicts to an admin decision and a customer needs
a remedy when a paid order stalls. The window's far end is structural: escrow
auto-release completes the order, COMPLETED has no DISPUTED edge, and the
sweep's `status: "DELIVERED"` scan never sees a DISPUTED row — one knob
(AUTORELEASE_HOURS, default 72h) governs both freeze and close, so they can
never drift. Eligibility is structural in the flip's WHERE clause (my order +
openable status + no dispute yet + a SUCCESS deposit exists); the conditional
updateMany makes the opener lose the race against the auto-release sweep
honestly, and Dispute.orderId @unique collapses double-opens (P2002 answered).

## D-073 · Step 14 · The ruling: four escrow exits sharing the Step 10 orchestrators
**Decision:** frozen means frozen — zero journals touch a disputed order between
the flip and the ruling. RELEASE reuses `completeOrderAndRelease` via a new
`from` parameter (one code path, so fee math, journals, events and metric hooks
cannot drift between delivery confirmation and admin release); FULL_REFUND
reuses `refundPaidOrder(from: ["DISPUTED"])` with `refundMinor` recorded from
the ledger BEFORE the drain; REDO is a pure code edge (DISPUTED → ADJUSTMENTS,
no money — the order later completes through the normal path, and the check
suite proves the pipeline resumes end-to-end); PARTIAL_REFUND posts a single
four-line journal that drains ESCROW completely in one balanced move
(DR ESCROW held / CR CASH refund / CR PLATFORM_FEE / CR TAILOR_AVAILABLE kept)
with fee = bps × max(0, subtotal − refund) — the refunded share is never
commissioned — and the invariant refund + fee + kept = held with kept > 0
enforced before any write. A zero fee posts no PLATFORM_FEE line (the ledger
records movements, not zero placeholders — found when a near-total refund
legitimately zeroed the commission base). Every ruling writes
resolution/refundMinor/resolvedBy/resolvedAt, an OrderEvent with the money
story, an audit row, and a recompute (dispute rate moved at OPEN, result-
independent — D-077); the conditional dispute flip (status in active set)
makes a double ruling impossible.

## D-074 · Step 14 · One append action, role-aware; state machine advances on the tailor's first word
**Decision:** a single `addDisputeMessage` serves both parties and admins —
membership is structural (the order's customer, the order's tailor, or a user
with the ADMIN role), the role is derived at insert, body OR at least one photo
is required, photos must be minted `/api/files/dispute/` names. The state
machine is OPEN → TAILOR_RESPONDED (conditional flip on the tailor's FIRST
message only — customer evidence and admin notes never advance it) →
UNDER_REVIEW (optional admin bookkeeping, conditional) → RESOLVED. Four
notification types join the catalog: dispute.opened (tailor), dispute.responded
(customer), dispute.evidence_added (counterparty of the author),
dispute.resolved (both — the admin is the actor, so notifyOrderEvent's
counterparty resolution naturally reaches the two parties).

## D-075 · Step 14 · Dispute evidence is private: chat-mode signed URLs
**Decision:** a `dispute` upload kind (images, 8MB, magic-byte sniffed, any
signed-in user — the message action re-verifies membership before a row
references them) lands in `uploads/dispute/`, served by
`/api/files/dispute/[name]` with the chat route's exact discipline: session
required, HMAC domain `dispute-url-signing:v1` (derived from NEXTAUTH_SECRET —
the chat key cannot verify a dispute URL and vice versa), 30-minute TTL,
`Cache-Control: private, no-store`, unguessable 32-hex names + FILENAME_RE
(no directory reads). Signatures are minted only by pages that proved dispute
membership (either party's order page, the admin console) and re-verified on
every read — never the public-bucket semantics review photos use.

## D-076 · Step 14 · Admin disputes console: ledger-truth context, optional review flag, hold-to-confirm ruling
**Decision:** `/admin/disputes` (status-filter tabs with live counts, active
cases oldest-first because frozen escrow ages, ledger-derived amounts per row —
never the order row) + `/admin/disputes/[id]` (order context, both parties
with dispute rate, the shared thread with platform-note posting, and the ruling
panel: four plain-language radio options with consequences, a whole-naira
partial-refund input with live kept-share preview (customer X · fee Y · tailor
keeps Z), a ruling note that lands in the thread + notifications + audit, and
hold-to-confirm submission — the same spec §8 affordance as the customer's
opener). "Mark as under review" is optional bookkeeping (a ruling is valid from
any active state — an obvious case shouldn't require a fake intermediate
click). The admin home gains an "Active disputes" stat + console link. The
actions re-verify the ADMIN role against the DB per Section 13 (admin-kyc
pattern) with rate limits; partial refunds are validated against ledger-held
escrow, and a refund that would swallow the tailor's whole share is refused
with "rule a full refund instead".

## D-077 · Step 14 · Seed: two adjudicated histories; result-independent dispute rate; 78-check suite
**Decision:** the seed adds two fully-adjudicated cases on fresh orders
(Amaka's Step-13-verified numbers untouched): Chinedu PARTIAL_REFUND (collar/
sleeve deviation, ₦10,000 back, 4-line journal + 4-message thread) ending
COMPLETED, and Fatima FULL_REFUND (wrong fabric, uncontested) ending REFUNDED
— so the console, thread UI and dispute rate have real history. disputeRate
counts OPENED disputes regardless of outcome (a tailor who wins five disputes
still caused five frozen escrows; outcome weighting is a Phase 2 metric with
the Review approved flag). `scripts/check-disputes.ts` runs 78 adversarial
checks: open eligibility (not-mine/unpaid/REQUESTED/COMPLETED-refused, double-
open), thread semantics (first-response single flip, outsider refused, admin
notes, closed threads), under-review races, all four rulings' journal math
(incl. the deposit+balance shape where kept-share is actually reachable —
with held = subtotal and bps < 100% it never is), REDO round-trip, sweep
interplay over HTTP (disputed DELIVERED frozen; undisputed auto-released;
post-release open refused; Bearer gate), evidence URL signing (expiry, tamper,
cross-domain, no-session, traversal), and the global ledger balanced after
every group. Browser E2E (three sessions: Ngozi/Amaka/admin) walked a live
order from placement through dispute → response → UNDER_REVIEW → PARTIAL_
REFUND ruling, with SSE notifications on both sides, the kept share landing in
the earnings balance, dark mode + 390px clean.

## D-078 · Step 15 · Admin IA: nav rail + eleven consoles; what stays out
**Decision:** the admin surface gets a persistent nav (sticky left rail on
desktop, horizontal chip strip on mobile — `AdminNav`, no animation, spec
3.13) with eleven consoles: Home (GMV), Orders, Ledger, Payouts, Disputes,
Verification (KYC), Listings, Reviews, Flags, Tailors, Coupons, Fees, Audit.
Deliberately NOT built (recorded as the honest v1 line): the general users
browser (user data is reachable through orders/tailors/studio context; a
full account-management console is a Phase 2 surface), CMS content editing
(homepage banners/FAQ), platform settings beyond the commission default,
and message report/block UI (the leakage audit trail exists; the report
affordance for chat needs a moderation queue design first). The layout
guard stays the Step 4 double-gate: layout is UX, every action re-checks
ADMIN against the DB (Section 13) — proven over HTTP in check-admin group
1 with minted next-auth session tokens (JWE dir+A256GCM over an HKDF
key, the exact v4.24 encode shape).

## D-079 · Step 15 · GMV dashboard: ledger-truth aggregates, zero schema change
**Decision:** GMV = Σ totalMinor over orders with a SUCCESS escrow deposit
(money that actually entered the platform — REQUESTED carts don't count);
realized fees = Σ platformFeeMinor over the same set (the fee freezes at
release/ruling time, so in-escrow orders contribute 0 and the take rate
reads "realized", not projected); escrow held / tailor payable / promo
spend are ledger account balances. A 12-week GMV bar renders as inline
server-side SVG (no client JS, no animation, `aria-label` per bar — NOT
`<title>`, which React 19 hoists as document metadata and SSR renders
empty: an E2E-caught hydration mismatch, fixed by deterministically
formatted labels in aria attributes). Month labels are hand-formatted
("18 Oct"), not `toLocaleDateString("en-NG")` — Node and browser ICU
disagree on en-NG ordering. All aggregates live in
`src/lib/admin-stats.ts` as plain reads; the check suite proves the
snapshot equals independent aggregates to the kobo.

## D-080 · Step 15 · Coupons: platform-funded, frozen economics, promo top-up journal
**Decision:** `Coupon.active` (pause without destroying history — receipts
reference the code forever; delete is offered only at zero uses) and a full
redeem rail: checkout code entry on the review step (rate-limited preview
action re-derives the subtotal server-side), enforcement INSIDE the
placement transaction (active + unexpired + under maxUses, uses counted
from placed orders — the same number the console shows, so the gate and
the UI can never disagree; SQLite serializes writers which makes the
count race-safe here, a Postgres move needs a serializable tx or a claim
row — flagged for the deploy step). The discount hits the SUBTOTAL only,
percent rounds to the kobo, amounts cap at the subtotal. Acceptance and
quote-accept recompute `totalMinor = subtotal − discount (+ fee/counter)`.
Economics freeze at creation (no edit — the change path is a new code,
the retire path is pause). The ledger carries the subsidy: the deposit
holds the discounted total, and at release `PROMO_EXPENSE` tops the tailor
back up to the pre-discount value (fee commissioned on that same
pre-discount subtotal — the tailor delivered full value; partial-refund
rulings compose: kept = held + promo − refund − fee = subtotal + delivery
− refund − fee; FULL_REFUND returns exactly what the customer paid and
posts no promo line). Two E2E cycles proved it live: WELCOME10 at the
seeded 10% setting and admin-created SZN5 at a console-set 15% — fee
277,500 = 15% × 1,850,000 pre-discount, promo 92,500, tailor made whole,
ledger balanced.

## D-081 · Step 15 · Fees: one editable platform default in PlatformSetting; per-tailor overrides stand
**Decision:** a `PlatformSetting` key–value table (v1 key:
`commission.default`, integer bps) read INSIDE every money-moving
transaction via `resolveCommissionBpsTx` — precedence: tailor override >
setting row > DEFAULT_COMMISSION_BPS env > 10% hard default. Corrupt
setting rows degrade to the fallback on read (a hand-edited row can never
charge a bad fee), and fees already frozen on order rows never change
(D-045 stands). The console edits whole percents with hold-to-confirm.
E2E-caught bug (now fixed + documented): the first version wrapped
writeSettingInt + logAudit in one $transaction — logAudit writes through
the GLOBAL client, which on SQLite deadlocks on the tx's write lock until
the 5s timeout rolls everything back (the audit row survives via the
outside connection — a split-brain that looks like success). Every fee
action now writes first, audits post-commit (the discipline all other
admin actions already followed). Category-level and tier-based fee rules
are deferred: mixed-category orders make the per-category basis
ambiguous, and both are Postgres-scale questions; per-tailor overrides
satisfy the spec's "per tailor tier" at v1.

## D-082 · Step 15 · Moderation: listings/reviews notify, the audit log IS the report store, tailor restore lands
**Decision:** listing deactivate/reactivate always notifies the studio
(`listing.moderated`) — silent deactivation is bad operator behaviour —
and reactivation refuses when the studio isn't ACTIVE. Review moderation
gains the storefront's quiet report affordance (one text line, reason
required, rate-limited; rows land as `review.reported` audit entries —
no new table for a one-bit signal at v1 scale; the reviews console sorts
reported-first and shows the reason) and an admin hide/restore pair
(approved=false hides the review AND removes it from the rating
aggregate — the Step 12 recompute already filters; verified live:
4.8 (10) → 4.78 (9) → restored 4.8 (10)). The Step 12 debt lands:
suspend (reason required, `tailor.status` notification) AND restore for
SUSPENDED studios. The flags console surfaces the Step 11 leakage feed
plus repeat-refund signals in BOTH readings (refund-heavy studios =
service risk, refund-heavy customers = abuse risk, ≥2 threshold,
grouped in JS — Prisma's groupBy having-on-_count is shape-hostile
across versions); duplicate-account detection stays deferred (unique
phone/email constraints kill the trivial case; device/IP fingerprinting
is a real-volume problem).

## D-083 · Step 15 · Orders + escrow console; the non-dispute admin refund via the shared orchestrator
**Decision:** /admin/orders (status tabs with counts, search by number/
customer/phone/studio) and a read-only [id] page (items, money breakdown
incl. the coupon line, events, milestones, per-order ledger). The admin
refund — the recorded cancellation-matrix debt ("in progress → admin
decision") — reuses `refundPaidOrder` with `from` = the five pre-delivery
paid statuses (`PRE_DELIVERY_REFUNDABLE` in order-flow.ts, shared by the
action and the suite so they can't drift): DELIVERED belongs to the
customer's confirm window, DISPUTED to the disputes console, unpaid
REQUESTED orders are cancellations not refunds. Reason required (shown to
the customer), hold-to-confirm, `order.refunded` notifications both sides,
the 2-line reversal journal. The ledger console shows per-account balances
(credit-natured, PROMO_EXPENSE debit-natured) + a filterable entry browser
+ the global balanced invariant, with the CSV export honouring the same
filter. E2E: live order placed → accepted → paid → admin refund with
reason → REFUNDED + both parties notified + ledger balanced.

## D-084 · Step 15 · Payout console: retry (not approve), per D-070
**Decision:** the Step 13 deferred console lands as status tabs with
counts + sums, a tailor-filterable list, and RETRY on FAILED payouts —
`rearmPayout` (fresh reservation journal on the same row) + `drivePayout`
(provider accept) wrapped in one action, audited. No approval gate exists
by design (D-070: PENDING→PROCESSING is the provider's accept, not an
operator decision). Idempotence is the primitives': a double retry no-ops
on the conditional status flips (check group 8). The seeded FAILED payout
is TERMINAL for the sweep (attempts = retryMax = 3 — Sweep B's
`attempts < retryMax` skips it, so check-payouts' auto-pay leg for Amaka
stays green) and backdated past the weekly window (Sweep A's "paid
recently" gate), while the console's manual retry still accepts it —
exactly the D-068 story (automatic budget exhausted, administrator
judgement call). E2E: Retry click → PROCESSING, availability moved by
exactly one reservation.

## D-085 · Step 15 · Audit console + CSV exports: one computation feeds page and file
**Decision:** /admin/audit browses the append-only log (latest-first,
action-prefix + actor filters, meta as chips, 50/page). Exports follow the
statements discipline (D-069): `/admin/export/[ledger|payouts|orders]`
honours the console filters, the ledger CSV carries a reconciliation
footer (per-file DR/CR sums + a balanced yes/no), and the suite proves
CSV sums = database aggregates to the kobo. All three routes are
admin-gated (proxy bounces tokenless visitors; the route 403s
authenticated non-admins; anon gets no CSV body).

## D-086 · Step 15 · Seed + verification: 125-check suite, three regression suites, three-browser E2E
**Decision:** the seed gains three coupons (WELCOME10 live 10%, LAGOS5K
expired, FIRST10 exhausted via maxUses 0 — no fixture order needed, so
every verified number stands), the commission.default setting row (1000 =
the hard default, so the fees console has a real row and nothing moves),
one hidden review (approved=false on Chinedu's dispute order — excluded
from his 4.6 (5) aggregate by the recompute) plus one reported review
(audit row on Amaka's first history review with a realistic reason), and
one terminal-failed ₦45,000 payout for Amaka (initiate+reverse net-zero
journal pair + the notifyAdmins/notifyTailor notification pair — her
verified available balance is untouched by construction).
`scripts/check-admin.ts` runs 125 adversarial checks: the RBAC matrix
over HTTP on every console + order detail + exports (anon redirect,
customer/tailor ForbiddenCard, admin render — session tokens minted with
the exact next-auth JWE shape), coupon judgement math, the coupon order
release journal (fee on pre-discount subtotal, PROMO top-up, tailor whole,
escrow drained), partial + full refund compositions on coupon orders, the
fee resolution chain (override > setting > env > default, corrupt-row
degradation), the admin refund from-list guards (DELIVERED/DISPUTED/
unpaid refused, double refund no-op), payout re-arm/drive idempotence,
GMV snapshot equality with independent aggregates, CSV reconciliation
against the database, and the global ledger balanced after every group.
Regression suites stay green: check-payouts 94/94, check-disputes 78/78,
check-order-flow 59/59, check-reviews 59/59 (check-payments remains a
Step 9-era archive — its fixtures order from REQUESTED, which Step 10's
acceptance-before-payment rule correctly refuses; check-order.ts is a
one-off inspector with a hardcoded pre-Step-13 order number). Three-
browser E2E walked: coupon checkout (preview + re-judge at placement),
accept-with-fee keeping the discount, dev-sim payment, GMV dashboard,
order detail with the coupon line, live fee change (15%) flowing into a
second coupon release (SZN5), coupon creation, payout retry, audit rows
appearing, review hide/restore with live rating recompute, listing
deactivate with the studio notified live (SSE), admin refund with reason,
CSV export sums matching the console, dark mode + 390px with zero
horizontal scroll, and zero product console errors on fresh loads (the
residual hydration warning is the Next 16 dev-tools anchor injection —
dev-only, production builds don't carry it).

## D-087 · Step 16 · SEO: robots/sitemap routes, brand icons, OG card, JSON-LD graph, canonicals
**Decision:** the SEO pass replaces the permissive static robots.txt with
`src/app/robots.ts` (Next metadata route) — public catalogue crawlable,
`/admin /studio /account /checkout /cart /api /after-signin /dev`
disallowed, sitemap line tracking NEXTAUTH_URL — plus `src/app/sitemap.ts`
(home, /search, 8 categories, ACTIVE tailors, active listings capped at
500, revalidate 1h). Brand assets generated from the Logo component's
needle-and-thread mark: `src/app/icon.svg`, `apple-icon.png` (180×180
sharp), `favicon.ico` (ICO wrapping 48/32/16 PNG payloads — every modern
browser reads PNG-in-ICO; no BMP encoder needed) and a 1200×630
`public/og-default.png` (dark card, stitch diagonals, escrow chip) wired
into the root metadata's Open Graph + `summary_large_image` twitter card.
JSON-LD is a `@graph` everywhere: services keep Service+offers and gain
BreadcrumbList (Home → tailor → service), tailor storefronts gain
BreadcrumbList beside LocalBusiness, and the home gains WebSite +
SearchAction against the URL-driven /search. Canonicals: /search
collapses every filter permutation onto the clean browse URL;
/categories/[slug] self-canonical; service OG images fall back to the
raster default card when the seeded media are SVGs (WhatsApp/Facebook
don't render SVG OG). Private surfaces carry `robots: noindex` metadata
in their layouts — belt-and-braces with robots.txt — verified by spec.

## D-088 · Step 16 · Contrast tokens hardened; axe's clip-path blindness
**Decision:** five light-mode tokens darkened to clear WCAG AA 4.5:1 on
white, surface, surface-2 AND their own 10%-tinted chips/banners:
--accent-text #148a08→#107a06 (4.19→5.13 on bg), --text-muted
#6a6a6a→#5c5c5c (4.42 on tints→5.5+), --success #1a7f37→#157034,
--warning #a16207→#8a5606, --danger #dc2626→#b91c1c (4.13→5.45 on
danger/10). Dark-mode vivid tokens are untouched (bright-on-dark math
already passes). Two lessons: (1) axe-core resolves an element's
background WITHOUT applying clip-path — the tabs' hidden green copy
layer and the hold-to-confirm's clipped fill overlay were measured as
real backgrounds, failing contrast they never visually had. Fix at the
source: tab triggers use solid text-foreground (passes on surface-2 AND
on the green pill however the checker resolves the stack), and both
hold-to-confirm overlays only paint a background while a sweep is
visible (fully clipped at rest → nothing to misread, zero visual
change). (2) Raw `text-accent` links (audit pagination, ledger, admin
order/dispute links) moved to text-accent-text app-wide — zero raw
accent-text usages remain.

## D-089 · Step 16 · Focus visibility: the outline-none that out-specified the ring
**Decision:** the ui Button base carried an unconditional `outline-none`
(class specificity 0,1,0) that beat BOTH its own
`focus-visible:outline-2` and the global `:where(a,button,…):focus-visible`
ring (0,0,0) — every Button-linked control rendered with NO keyboard
focus indicator while :focus-visible matched. The class is removed
(click-focus still shows nothing — modern browsers only paint default
outlines on keyboard focus). The skip link's target `<main>` gains
`tabIndex={-1}` so Enter actually MOVES focus (not just scrolls), with
`focus:outline-none` on the container. The keyboard spec now asserts:
skip-link focus jump, ten consecutive tab stops through the header with
a visible indicator each (outline ≥2px or box-shadow ring — inputs use
the ring convention), gallery lightbox opens on Enter and closes on
Escape, storefront tabs rove with Arrow keys AND set data-keyboard
(disabling the clip transition — Section 7.2's "keyboard actions never
animate"), and checkout steppers stay focused through Enter.

## D-090 · Step 16 · Document structure: sr-only h2 panels and Label-in-Name
**Decision:** heading-order violations (h1 → card h3 skipping h2) fixed
with visually hidden panel headings rather than re-leveling card
components: /search gains `<h2 class="sr-only">Results</h2>` before the
grid, /categories/[slug] the same per category, and the tailor
storefront's three TabsContent panels each carry one (Services /
Portfolio / Reviews) — visually unchanged, structurally h1→h2→h3. The
header account menu's trigger had visible initials "NG" against an
aria-label that didn't contain them (label-content-name-mismatch);
the initials are now aria-hidden decorative and an sr-only span carries
"Account menu — signed in as {name}" — the name reads cleanly and the
visible text no longer has to be a substring of it.

## D-091 · Step 16 · GMV chart: aria-hidden bars + sr-only data list
**Decision:** D-079 put per-week labels in `aria-label` on the chart's
`<rect>` elements (React 19 hoists SVG `<title>`, so that path
hydrates empty). axe flags aria-label on rect as aria-prohibited-attr
(rects carry no implicit role). The bars and baseline are now
`aria-hidden="true"` pure graphics under the SVG's own role="img"
summary label, and the per-week numbers live in an sr-only `<ul>` —
screen-reader complete, hydration-safe, and the D-079 lesson is
preserved in the comment.

## D-092 · Step 16 · Production E2E infrastructure: standalone + env, OTP budgets, verified storageState
**Decision:** Playwright runs against the PRODUCTION standalone build
(`bun --env-file=.env .next/standalone/server.js`) — the dev-sim
payment/payout routes are gated on missing Paystack keys, not NODE_ENV,
so the full journey runs in prod shape. Three environment lessons: the
standalone server does NOT load .env (OTP_PEPPER/NEXTAUTH_SECRET/
CRON_SECRET were silently absent after the sandbox reset — every OTP
request 500'd and cron routes 401'd), fixed by --env-file at start; the
OTP endpoint rate-limits 1/phone/60s AND 10/IP/hour in-memory, so
global-setup signs each role in ONCE and saves storageState to `.auth/`
(root, not test-results/ — Playwright wipes its output dir every run);
and a state is reused only when younger than 20 minutes AND verified
signed-in (loading the role home and finding the account-menu marker) —
a database re-seed rotates every user id and silently invalidates JWT
sessions no matter how fresh the cookie file is, which previously
turned half a suite into signed-out redirects that AXE PASSED (the
signin page is also axe-clean; only the noindex meta check caught it).
Stale states re-sign-in automatically.

## D-093 · Step 16 · Full-chain E2E: one order, every rail, money asserted per hop
**Decision:** `tests/e2e/full-chain.spec.ts` walks a single ₦18,500
Ankara dress through the entire platform in the production build:
service page → Order now → checkout (six measurement inputs, Tailor
delivers + seeded address, WELCOME10 preview showing ₦16,650 in the
Total-due-to-escrow row) → tailor Accept & request payment → Pay into
escrow → /dev/pay simulator (amount re-read from the DB, "Simulate a
successful payment" — the aria-label IS the accessible name, visible
text is not) → Start work → Work finished → hand-over code read from
the customer's "On its way to you" card → Verify code & mark delivered
→ "Received, looks good" → escrow release toast → Request payout ₦6,000
(Enter confirms hold-to-confirm instantly for keyboard) → /dev/payout
"Settle" → earnings shows the ₦6,000 PAID. Each checkout step also gets
an inline axe audit (the surface Lighthouse can't reach). Race lessons:
server actions resolve before their UI refresh — wait for the new
PROCESSING entry on earnings before navigating to the simulator, and
wait for "Delivered — waiting on the customer" (a post-commit panel)
before the customer confirms; a settled payout DROPS OUT of the
simulator's in-flight list, so "No transfers in flight" is the settle
assertion and the PAID badge is asserted on the earnings page.

## D-094 · Step 16 · Motion audit — every animated interaction, Before/After/Why
**Decision:** the full inventory, verified in the production build
(exactly 7 keyframes, zero forbidden patterns — no transition-all, no
scale(0) entrances, no bare ease-in; the only grep hits are the home
page's documentation copy):

| Interaction | Naive build | What ships | Why |
|---|---|---|---|
| Card/list entrance | fade+slide every load, or none | `.rise`/`.stagger` 250ms ease-out via @starting-style, one-shot | perceived speed without loop noise; reduced-motion forces opacity 1 / no transform |
| Search suggest | pop or none | suggest-in 150ms ease-out | hints arrive without stealing focus |
| Chat messages | none | msg-in 150ms ease-out | reading continuity |
| Typing indicator | spinner | typing-dot 1.2s ease-in-out, 0.15s stagger | conversational affordance |
| Skeletons | opacity pulse | skeleton-sweep 1.8s ease-in-out sheen | calmer than blink; sheen removed entirely under reduced-motion |
| Busy spinners | none | spin 700ms linear | the one looping animation that stays (activity, not decoration) |
| Money/status flash | none | flash-bg 600ms ease-out, background only | attention without movement |
| Checkout steps | slide panels | 150ms opacity + ±14px translate per direction, @starting-style | direction cue; reduced-motion keeps a 150ms opacity dip only |
| Tabs | instant | clip-path wipe 250ms ease-in-out over duplicated active pill | Section 8 colour wipe; data-keyboard disables it — keyboard never animates |
| Drawers/dialogs | instant | vaul/@starting-style transforms | spatial origin; killed to 0.01ms by the global reduced-motion rule |
| Button press | :hover colour only | `.pressable` scale(0.97) 160ms ease-out on :active | tactile; transform disabled under reduced-motion |
| Card hover lift | transform on hover (sticks on touch) | `.hover-lift` inside @media (hover:hover) and (pointer:fine) | no sticky hovers on touch devices |
| Cart badge | none | data-bump scale pulse, 200ms transition (not keyframes) | one-shot attention |
| Gallery lightbox | fade | FLIP from thumbnail rect (JS), skipped entirely when prefers-reduced-motion | spatial continuity, opt-out honoured in JS not just CSS |
| Map picker | leaflet default flyTo | reduced-motion → duration-0 flyTo (JS matchMedia) | same opt-out at the library boundary |

System verification: the global
`@media (prefers-reduced-motion: reduce)` kill-switch (0.01ms
durations, iteration 1, scroll-behavior auto) plus component-specific
overrides (rise/stagger visible, skeleton sheen removed, pressable
transform off); `html[data-scroll-behavior="smooth"]` with the
reduced-motion override; 20 `hoverfine:` variant uses + the gated
.hover-lift; JS checks in lightbox + map-picker (matchMedia).

## D-095 · Step 16 · Lighthouse record; unused dependencies recorded, not removed
**Decision:** Lighthouse 13.5 (throttled, headless chromium-1200) on
the five public pages, final: home 91-99 perf / 100 a11y / 96-100 best-
practices / 100 SEO; search 89-94/100/96/100; category 94/100/96/100;
tailor 94-96/100/96/100; service 90-96/100/96-100/100. LCP 1.6-3.3s
across runs — the variance is the sandbox (Chrome tab crashes under
4x CPU throttling; ERR_INSUFFICIENT_RESOURCES), proven environmental by
the unthrottled console check: five public pages, zero console errors,
zero page errors, zero real request failures (only ERR_ABORTED Next
router prefetch cancellations, which are normal). The two
"unused-javascript" chunks (69KB+22KB) are Turbopack framework
router/runtime chunks flagged on every Next app — recorded, not chased.
Dependencies recorded for a later cleanup pass, deliberately NOT removed
in this step: recharts (zero imports — an early chart wrapper exists
unused), framer-motion (zero imports), leaflet is a real dependency of
the onboarding map picker (dynamic-import candidate if the bundle
matters). /help and /legal content pages deferred — they need copy,
not scaffolding. Axe completes the picture Lighthouse can't reach:
9 spec-driven audits (6 public + customer/tailor/admin surfaces) all
violation-free.

## D-096 · Step 17 · Deploy bundle: config-as-files, no new runtime deps
**Decision:** the deployment layer ships as plain operator-owned files
(`deploy/`): the reverse-proxy config, five systemd units (app +
orders/payout sweep timers + backup timer), gen-env.sh, restore.sh,
OPERATIONS.md, plus `.env.production.example` and two app-side
additions (health route, instrumentation.ts). No Docker, no
orchestrator, no infrastructure-as-code abstraction.
**Why:** the launch target is a single self-hosted VM (D-001); systemd
and the proxy are already on any Debian/Ubuntu box, need zero extra
runtime dependencies, and stay debuggable with standard tools
(journalctl, systemctl). A container layer would add a second thing to
patch and learn for zero launch-scale benefit.
**Review needed:** if the platform ever moves to managed hosting, the
app is already portable (standalone build + absolute env paths).

## D-097 · Step 17 · /api/health is a money tripwire, not a ping
**Decision:** one endpoint, three checks, each independently reported:
DB reachability, the global ledger-balance invariant (Σ debits === Σ
credits — the same check every money suite asserts), and uploads-root
writability (probe file round-trip). 200 only when all pass; 503 with
per-check detail otherwise; `no-store`. Verified both ways: healthy
boot → 200; live-corrupted ledger → 503 with `ledger ok=false` (then
restored → 200); unwritable UPLOAD_DIR → 503 with the ENOENT detail.
**Why:** a marketplace that serves pages while its ledger is unbalanced
is lying to everyone; health should be the tripwire that pages a human
before the books drift further. Uptime monitors get a real signal
(≠200) instead of a green checkmark over a fire.

## D-098 · Step 17 · Sentry runtime-only; zero build footprint
**Decision:** `src/instrumentation.ts` (Next 15+ hook) initialises
`@sentry/node` (v11) from `SENTRY_DSN` via dynamic import inside
`register()`; `onRequestError` forwards request-scoped failures with
route context via `captureException` (v11 has no `captureRequestError`
— that's the @sentry/nextjs build-time API; the contexts-based forward
carries the same information). No withSentryConfig, no client SDK, no
tracing (tracesSampleRate 0), no source-map upload. Empty DSN loads
nothing — boot-verified both with and without a DSN.
**Why:** every Sentry build-time integration adds config surface and
bundle weight for benefits a launch-scale marketplace doesn't need yet;
the runtime hook catches what matters (unhandled server errors) and
every deferred piece is additive later. v11 note: request PII is off
unless requestDataIntegration is added — we don't add it.

## D-099 · Step 17 · Backups = online snapshot + restore drill
**Decision:** `scripts/backup.ts` does `VACUUM INTO` (SQLite's own
consistent online snapshot) + uploads tar (modes preserved — KYC files
are 0600) + a JSON manifest (SHA-256s, counters, the ledger-balance
invariant, versions) + retention (newest overall; newest/day for 7
days; newest/ISO-week for 4 weeks — verified with synthetic aged
backups). `deploy/restore.sh` is the drill: copy → verify
(integrity_check, foreign_key_check, counters, ledger balance) → BOOT
the restored file on :3001 → require /api/health 200 → clean up. Full
drill executed and PASSED, including the detail that VACUUM INTO
outputs a `delete`-journal file which the app flips back to WAL on
boot (self-healing by D-100's design).
**Why:** a backup nobody restored is a hope, not a backup. Litestream
is documented in OPERATIONS.md as the continuous-replication upgrade
for when a 24h RPO is too coarse.

## D-100 · Step 17 · SQLite pragmas: verify-then-fix (WAL only)
**Decision:** probed Prisma 6.19/SQLite 3.46 empirically
(`scripts/verify-sqlite-pragmas.ts`): the engine already sets
busy_timeout=5000 and foreign_keys=ON on every pooled connection —
only journal_mode is left at `delete`. So db.ts flips WAL once at boot
(idempotent, persistent in the file header, self-healing after a
restore) and touches nothing else; query logging becomes dev-only
(prod was shipping every SQL line to server.log). synchronous stays
FULL.
**Why:** cargo-culting a pragma stack would have re-set things the
engine already guarantees — and `PRAGMA journal_mode` via the pooled
client is the one change with real concurrent-reader benefit. Every
claim above is probe-verified, not documented-elsewhere-believed.

## D-101 · Step 17 · systemd: EnvironmentFile + loopback bind + sandbox
**Decision:** e-tailor.service runs the standalone server with
`EnvironmentFile=/opt/e-tailor/.env` (the standalone server does NOT
read .env itself — the Step 16 lesson, now structural), HOSTNAME=
127.0.0.1 (app binds loopback; the proxy is the only public listener),
Restart=always, and ProtectSystem=strict with ReadWritePaths=/data (all
writable state on the volume). Sweep timers (orders + payouts, every
15 min, Persistent=true) curl the CRON_SECRET-guarded endpoints; a
backup timer runs nightly at 02:30. systemd-analyze-verified (only the
expected target-server binary-path warnings).
**Why:** one unit file per concern, journal-owned logs, and a sandbox
that makes the "everything writable lives on /data" rule mechanical
instead of aspirational. Persistent=true matters specifically because
the sweeps are time-sensitive (auto-release, SLA expiry).

## D-102 · Step 17 · Schema stays db push-based at launch
**Decision:** no migrations directory for the SQLite launch; upgrades
run `prisma db push` (documented in OPERATIONS.md §9 with the
backup-before-upgrade procedure). `prisma migrate deploy` is documented
as the Postgres-path tool.
**Why:** migrations for a single-instance SQLite file buy workflow
ceremony without a second environment to reconcile against; the schema
is already Postgres-portable (D-001/D-002) and `migrate` becomes the
right tool exactly when the graduation happens. Introduced at step 17
of 17, a migrations retrofit would be risk without benefit.

## D-103 · Step 17 · The env contract is checkable, and the check runs
**Decision:** `.env.production.example` is the full annotated contract;
`scripts/check-env.ts` scans src/scripts/tests/deploy for every
`process.env.X` read (plus the one dynamic accessor, `numEnv`) and
asserts each is documented in BOTH templates, and that every template
key is either read or on an explicit reserved-unused allowlist
(PAYSTACK_PUBLIC_KEY) — framework vars (NODE_ENV, PORT, …) and
test-runner vars (E2E_BASE_URL) are categorised, not ignored. It
caught three real drifts on first run (SENTRY_*, the PERF_* dynamic
reads, DEV_WEBHOOK_SECRET prod documentation) plus its own comment
matching its regex. `deploy/gen-env.sh` generates the secret half of a
production .env (openssl, mode 600, refuses overwrite).
**Why:** env vars are the app's real configuration interface; without a
drift check the templates rot and the next operator boots with a
missing CRON_SECRET and no signal. The check is cheap enough to run in
any future CI.

## D-104 · Step 17 · Playwright pinned exact after a caret drift bit
**Decision:** `@playwright/test` is pinned `"1.57.0"` (exact, no caret)
in devDependencies.
**Why:** during this step's `bun add @sentry/node`, the caret range
silently resolved playwright 1.57.0 → 1.64.1, which wants
chromium_headless_shell-1248 while the environment caches 1200 — the
suite failed at browser launch with a confusing executable-missing
error. Exact pins for toolchain deps whose binaries are
environment-cached turn that class of failure into a visible upgrade.

## D-105 · Post-spec · Render.com is a supported launch target
**Decision:** the app deploys on Render via `render.yaml` (repo-root
Blueprint: one web service on the native Node runtime running bun, a
3 GB persistent disk at `/data`, and the two sweep cron jobs as
CRON_SECRET-authenticated HTTP callers). `deploy/RENDER.md` is the
Render runbook; `deploy/OPERATIONS.md` + the systemd/Caddy files remain
the canonical VM path. Two app changes made the build portable:
`generateStaticParams` on `/categories/[slug]` and the `sitemap.ts`
catalogue queries now degrade gracefully when no database is reachable
at build time (empty prerender set / static-routes-only sitemap) —
Render's build pipeline runs without the disk attached; proven by a
full `next build` with `DATABASE_URL` pointed at a nonexistent file.
**Why Render works for this app:** standalone Next server + env-driven
state paths (`DATABASE_URL`/`UPLOAD_DIR`/`BACKUP_DIR`) + health
endpoint + secret-guarded HTTP sweeps — every Render-relevant seam was
already env-shaped. Bun runs on Render's native Node runtime
(buildCommand/startCommand), so no Dockerfile is needed (docker remains
the escape hatch if Render's bun version ever misbehaves).
**Accepted constraints:** web service must be paid (disks don't attach
to free instances; free also spins down after 15 min and would miss
Paystack webhooks); single instance only (disk attaches to one service
— consistent with the single-process architecture, D-100/D-102); brief
downtime on each deploy (disk re-attach); cron services cannot read the
disk, so scheduled backups are Render's daily disk snapshots and
`scripts/backup.ts` is run ad-hoc from the service Shell (an S3-upload
step in backup.ts is the recorded seam for true offsite copies).

## D-106 · Post-spec · Production database is Supabase PostgreSQL
**Decision:** the production `DATABASE_URL` is a **Supabase session-pooler**
Postgres URL (`…pooler.supabase.com:5432/postgres?pgbouncer=true` — never
the `:6543` transaction pooler, which breaks Prisma prepared statements
and hangs `migrate` on advisory locks; never the IPv6-only direct URL).
SQLite remains the dev/demo default; the Postgres schema is *derived*:
`prisma/schema.postgres.prisma` is a pure provider swap of
`prisma/schema.prisma` (`bun run pg:schema`), drift-guarded by
`bun run pg:check`, and migrations are committed under `prisma/migrations/`
(provider=postgresql), applied by Render's `preDeployCommand` via
`prisma migrate deploy`. App-side dialect surface: `dbDialect`/`isPostgres`
+ the `ci()` shim in `src/lib/db.ts` (SQLite `LIKE` is ASCII-case-insensitive,
Postgres `LIKE` is not — `mode: 'insensitive'` is rejected by the
SQLite-generated client, so it must be spread conditionally); the WAL
pragma flip is dialect-gated (`PRAGMA` is a syntax error on PG).
`scripts/backup.ts` branches by dialect: `VACUUM INTO` (SQLite) vs
`pg_dump --format=custom` (Postgres; a missing binary is an honest
recorded `SKIPPED`, a real failure is fatal). `deploy/SUPABASE.md` is the
DB runbook (§1 project creation … §8 free-tier inactivity pause/pricing).
**Why Supabase over the Render disk for the DB:** decouples the database
from the app's deploy lifecycle (disk stop-the-world restarts), real free
tier, managed daily backups on Pro, Frankfurt-region colocation with the
Render web service — while using zero Supabase features beyond managed
Postgres itself, so the runbook ports to any managed PG by swapping the
dashboard steps.
**Local parity:** `bun run pg:local` (`scripts/local-pg.mjs`) boots an
embedded real Postgres in `.pglocal/` (port 5433, persistent), creates the
db, runs the same `migrate deploy`, and parks in the foreground;
`pg:local:stop` fast-shuts the postmaster via `postmaster.pid` + SIGINT
(= `pg_ctl stop -m fast`) so it works even after an abrupt parent death.
Verified end-to-end on the embedded cluster: seed → 138 ledger lines
balanced to the kobo (Σdebits===Σcredits, the `/api/health` tripwire
invariant) → cross-case `contains` via `ci()` → restart persistence →
clean stop. (`scripts/verify-pg.ts` re-proves it.)
**Alternatives considered:** staying SQLite-on-disk (kept as the documented
VM path, OPERATIONS.md §10/§13); Render's own Postgres (viable — Supabase
won on free-tier backups story and region fit); Neon (fine, no decisive
edge).

## D-107 · Post-spec · The build generates the right Prisma client by sniffing DATABASE_URL
**Decision:** `scripts/prebuild.mjs` runs from `bun run build`, `bun run dev`
and `postinstall`: it reads `DATABASE_URL`, picks the schema (`file:`/unset →
`prisma/schema.prisma`, `postgres://` → `prisma/schema.postgres.prisma`),
hard-errors on unrecognised protocols, and runs `prisma generate` for that
schema. `render.yaml`'s explicit `bunx prisma generate --schema …` stays as
belt-and-suspenders.
**Why:** `next build` imports every route module, every route imports
`@/lib/db`, and a missing generated client (fresh clone; a manually-created
Render web service whose build command skips `prisma generate`) kills the
build with the notoriously cryptic
`Error: Failed to collect page data for /api/files/kyc/[name]`. It also
heals the stale-dialect trap: flipping `DATABASE_URL` between SQLite and
Supabase without regenerating the matching client. With prebuild wired into
the lifecycle, a plain `bun install && bun run build` works everywhere:
fresh clone, manual Render service, CI.
**Rule mirrors `dbDialect` in `src/lib/db.ts`** — the two must never disagree;
both treat `file:` as SQLite-default and `postgres://` as the derived-schema
path, and both refuse anything else.

## D-108 · Post-spec · Render FREE-tier path: uploads move to Supabase Storage behind the D-022 provider seam
**Decision:** `src/lib/storage.ts` gains a second provider selected by
`STORAGE_PROVIDER` (`disk` default | `supabase`). The supabase provider
implements the same three-call surface (`saveBuffer` / `readStored` /
`deleteStored`) against the Supabase Storage REST API — zero new
dependencies (plain `fetch`, service_role key auth, `x-upsert` on
uploads, 30 s timeout). Public kinds (portfolio/listing/review) map to
`SUPABASE_BUCKET_PUBLIC` (default `e-tailor-public`), private kinds
(kyc/milestone/chat/dispute) to `SUPABASE_BUCKET_PRIVATE` (default
`e-tailor-private`); the object key mirrors the disk layout
(`<kind>/<name>`), so DB-stored `/api/files/<kind>/<name>` paths and all
signed-URL logic are unchanged under both providers — call sites don't
change (the D-022 promise, kept). Config is validated lazily (never at
module import) so a missing env can't recreate the D-107
"Failed to collect page data" build failure.
**Why:** the Render free tier has no persistent disks and its cron
services lost the free plan, so the paid blueprint (disk +
`preDeployCommand` + cron services) cannot run there. Free + Supabase
Storage + external keep-alive/sweeps (cron-job.org) is the $0 path:
web service always awake (pinger every 10 min beats the 15-min
spin-down, and Paystack retries webhooks ≤ 72 h regardless), sweeps hit
the same CRON_SECRET routes, migrations run once locally (preDeployCommand
is paid-only). The `/api/health` uploads check is now `probeStorage()`
(provider-aware: disk write-probe or Supabase upload+read+delete round
trip) so the money tripwire keeps its meaning on both tiers.
**Constraints accepted on free:** 512 MB RAM, ephemeral local disk
(backups of uploads live in Supabase; `scripts/backup.ts` remains the
VM/paid path), keep-alive is a tolerated-but-gray practice. Switching
tiers later is config-only (`STORAGE_PROVIDER` flip + disk attach);
existing Storage objects don't self-migrate (documented in RENDER.md §0).
**Verified:** `bun scripts/verify-storage.ts` — a local mock of the
Supabase Storage REST protocol proves both providers against the same
interface contract (round-trips, bucket routing, 404→null, traversal
guards, auth failure, config guards, probes).

## D-111 · Post-spec · Soft launch keeps the demo seed as showcase content
**Decision:** at the staging → production flip we do NOT wipe the demo
seed (9 users / 7 listings / 24 orders / 138 ledger lines, phones
0800000001/2 and 08012345678). It stays as marketplace showcase
content so the live site opens with populated search results,
storefronts and reviews instead of empty states. The wipe path remains
documented in RENDER.md §11 step 5 for a harder cut later
(`prisma migrate reset` against the Supabase session-pooler URL, skip
the seed, onboard through /studio/onboarding).
**Why:** a marketplace with zero tailors cannot demonstrate its own
value — the seed IS the soft-launch merchandising. The safety analysis
holds because money movement is bank-gated end to end: `createPayout`
refuses a tailor without `bank.providerRecipientCode`
(src/lib/payout-flow.ts), and the weekly sweep skips such tailors
explicitly (`"<slug>: no bank"` in /api/cron/payout-sweep) — demo
escrow balances simply accrue and nothing can pay out until a real
human completes KYC + bank details on the account.
**Operational consequence:** once real Paystack keys are live, a real
customer CAN pay for a demo listing — the charge is real and escrow
holds it, but the demo tailor can never withdraw it. Unwind through
the admin orders/disputes console (D-083 refund paths); onboard the
first real tailors before any paid marketing. All seeded/demo money
movement is DB-journaled only (the /dev simulators never touched a
real provider), so flipping to live keys starts provider state clean.

## D-112 · Post-spec · Custom request board: briefs → bids → award reuses the order pipeline untouched
**Decision:** the Phase 2 "job board/bidding" item ships as two additive
tables — `CustomRequest` (customer brief: category, budget ceiling,
deadline, fabric-source choice CUSTOMER/TAILOR/EITHER, public inspiration
photos via a new `request` upload kind, optional measurement-profile
snapshot, `expiresAt` board window) and `Bid` (one per tailor per
request, unique; PENDING edits in place; WITHDRAWN frees a re-bid).
The customer awards ONE bid; the award converts atomically inside one
transaction — request flips OPEN→AWARDED (conditional `updateMany`), the
bid ACCEPTS, the other PENDING bids DECLINE, and
`convertAwardedRequestToOrder` (src/lib/requests.ts) creates an inactive
anchor Listing + a standard `Order` at REQUESTED (subtotal = bid price,
measurement snapshot adopted, brief photos onto `OrderItem.refImages`,
fabric EITHER → null) + an ACCEPTED `Quote` row + a narrating
`OrderEvent`. The order then flows through the EXISTING machinery —
the tailor's respond/accept path (capacity, delivery fee, due date,
SLA), escrow payment, milestones, chat, delivery, disputes, reviews.
Money never moves on the board itself.
**Why:** re-deriving a second acceptance/payment path for board jobs
would duplicate the most dangerous code in the app; the conversion
instead is a thin bridge that lands the job at the pipeline's front
door. The synthetic listing keeps `OrderItem.listingId`'s required
invariant (every downstream surface — receipts, milestones, disputes,
reviews — keeps its assumptions) while `active: false` keeps it out of
search and the studio catalogue reads as history. The brief's photos
landing on `OrderItem.refImages` settles the Step 10/11 open question
about where customer reference images live. Bids are private between
bidder and customer (rivals surface as a COUNT only) so the board can't
become a poaching tool; brief photos are a public `request` upload kind
(board semantics — same treatment as portfolio) under unguessable
32-hex names.
**Bounds** live in src/lib/requests.ts as the single source of truth
(₦500 bid floor / ₦1M ceiling, 1–90 day turnaround, ≤6 photos, ≤5 open
briefs per customer, 14-day board window via `REQUEST_EXPIRY_DAYS`
clamped 3–60, documented in both env templates). The order-sweeps cron
gains a fifth section: OPEN briefs past `expiresAt` → EXPIRED, PENDING
bids declined, customer + bidders notified once (conditional flip =
idempotent). Closing does the same synchronously.
**Verified:** scripts/check-requests.ts (37 checks: bounds, conversion
adversaries, inactive anchor listing, zero escrow movement at award,
sweep auth/expiry/idempotency, ledger balanced throughout) + a browser
E2E golden path (scripts/e2e-requests.ts, 11 checks): post → bid →
award → converted order → tailor accepts → customer pays into escrow.


## D-113 · Post-spec · Floating-pill navbar (navbar.gallery inspo) — reskin, same elements

**What:** the full-width sticky bar becomes three floating white islands
over the page — a green-dot "open for orders" status pill (the inspo's
"available for projects" chip), a logo-badge + links pill, and an
actions island — each `rounded-full` with a hairline border,
`bg-surface/95` + backdrop blur and the new `--shadow-float` runtime
token (soft/diffuse in light, deepened for the near-black dark hero).
The header container itself is transparent; the home hero pulls up
behind the islands (`-mt-[76px] pt-[76px]`), recreating the inspo's
full-bleed-sky-behind-the-navbar effect.
**Why:** the user supplied navbar-inspo.png (Zenwood Studio) and asked
for the navbar design only. Every existing element survives — search on
the hero, cart/messages/bell/theme with their live wiring, role-aware
account menu, mobile drawer — this is a pure presentation change in the
same spirit as D-056/D-110: the marketplace keeps its density but borrows
the gallery piece's island language.
**Bounds and guards:** pills are `shrink-0` and breakpoint-tiered so the
axis never squeezes (measured: uniform 54px height, y=12, 32px gutters at
1440; no overflow at 768/834/900/1024/1100/1280 — "Become a tailor"
waits for lg, the status pill for xl). Touch targets stay ≥44px (size-11
inside py-1 pills). Anchored home sections gained `scroll-mt-24` (fixes
a pre-existing bug: headings jumped under the sticky bar). The avatar
trigger joined the island family (surface/95 + float shadow). The mobile
drawer title's "E-Tailor" leftover from the rebrand is now "Fitisha".
**Verification:** tsc clean (src/), eslint clean on touched files, build
green; hoverfine: selectors compile inside the hover media block; VLM
screenshot passes (light/dark/mobile/tablet/signed-in/secondary page)
plus a Playwright geometry probe (scripts/probe-navbar-geometry.ts,
probe-navbar-md.ts) asserting uniform heights, alignment and gutters.

## D-114 · Post-spec · Header slims to two islands; UI-kit showcase leaves the home page

**Decision:** at user request, the D-113 status pill ("open for
orders", xl-only left island) is removed — the header is now two
islands (logo+links pill, actions cluster) on desktop — and the "The
UI kit" demo section (the Step 2 verification showcase) is gone from
the home page along with its now-unreferenced `ui-kit-demo.tsx`
component.
**Why:** both were scaffolding-era artifacts on a production-bound
marketing surface. The status pill was decorative (the inspo's
"available for projects" badge, translated but not functional), and a
component gallery means nothing to a Nigerian customer looking for a
tailor.
**Consequential fixes found by the removal review:**
1. The footer's "Become a tailor" pointed at `/#ui-kit` (placeholder)
   — now `/studio/onboarding`, matching the header CTA.
2. The hero underlap pair was 76px while the real header is 78px
   (12 + 54 + 12; the D-113 comment miscounted the pill as 52px —
   it forgot the 2px border). The 2px shortfall left a body-bg
   (`--bg`) seam above the hero's `--surface` at y=0..2, visible in
   dark mode (#121212 vs #181818). Pair corrected to
   `-mt-[78px] pt-[78px]` — content still lands exactly at the header
   bottom, and the hero surface now reaches y=0.
3. Repo hygiene: an Oct-28 auto-commit had swept 1451 `.next-e2e`
   build-output files into git. Untracked + ignored; and the e2e
   pipeline's missing distDir wiring (the script always assumed a
   "custom distDir" that no config provided — builds silently went to
   `.next`) is now real: `next.config.ts` sets `distDir: ".next-e2e"`
   under `E2E_BUILD=1`, so `e2e-prepare.sh` works as designed again.
**Verification:** tsc clean (src/), eslint clean, production build
green (via the repaired e2e pipeline); scripts/verify-d114.ts — 8/8
DOM assertions (no status pill desktop+mobile, no #ui-kit, footer CTA
target, uniform 54px pills, 78px header, h1 clears pills, hero top at
y=0) — plus VLM passes on the full-page desktop and mobile
screenshots.

## D-115 · Post-spec · Icon library swapped: lucide-react → HugeIcons

**Decision:** every icon-library icon in the app now comes from
hugeicons.com — `@hugeicons/react` (the `HugeiconsIcon` component) +
`@hugeicons/core-free-icons` (MIT, ~6.1k icons). lucide-react is
removed from the dependencies entirely. Hand-drawn brand SVGs (the
LogoGlyph needle mark, the mobile hamburger, the doodle ornaments)
are not icon-library icons and stay as they were.
**Why:** user request ("replace all the icons with icons from
hugeicons.com"). The free pack is stroke-based at 24px/1.5 — a close
aesthetic cousin of lucide, slightly lighter.
**How:** codemod (scripts/migrate-to-hugeicons.mjs) over all 96 files
that imported lucide — 334 JSX sites plus 15 icon-as-value references
(stat cards, wizard step metadata, KIND_ICON map, response-mode
tuples) that needed hand-fixing because an IconSvgObject is data, not
a component: value sites keep the mapped name and render sites wrap
in `<HugeiconsIcon icon={...}>`. Every one of the ~90 lucide names
was mapped to a specific HugeIcons glyph **verified against actual
SVG geometry** (scripts/dump-hugeicon-geometry.cjs), not by name —
e.g. `Loader2` → `LoaderCircle` (270° open arc, spins visibly),
`ArrowRight` → `ArrowRight02` (tail+head; `ArrowRight01` is a fat
chevron), `Lock` → `LockKeyhole` (hugeicons' `Lock` is a circular
design), `Timer` → `StopWatch`, `Download` → `Download04`.
**Styling invariants held:** hugeicons paths bake
`stroke="currentColor"` and no fill attr, so Tailwind `text-*` colors
and `fill-warning` star fills propagate exactly as with lucide
(proven by computed-style probe: filled rating stars render
`fill: rgb(138,86,6)` solid amber); CSS `size-*` classes override the
24px width/height attributes; className/aria props pass through
SVGProps. `animate-spin` loaders spin the arc exactly like lucide.
**Verification:** tsc clean (src/), eslint clean (all of src/),
production build green; DOM probe (3 header hugeicons at sw 1.5,
currentColor); D-114 regression probe 8/8 still green; 14 screenshots
across light/dark/mobile/home/search/signin/storefront (reviews tab
activated)/service/account/requests/studio/earnings with VLM passes —
icons clean everywhere, solid/outline star semantics intact.

## D-116 · Post-spec · Real OTP delivery: Termii hardened for production

**Decision:** the SMS layer stays provider-abstracted with Termii as
the production provider, but every OTP/transactional send now goes on
Termii's **DND (transactional) route** by default (`channel: "dnd"`,
overridable via `TERMII_CHANNEL`). Sending is wrapped in a 10s abort
timeout with exactly one retry on 5xx/network failures; 4xx never
retries (bad key / drained wallet never gets better). Termii's
response body is parsed: `message_id` + wallet `balance` are logged
per send, with a warning below `TERMII_BALANCE_WARN` (default ₦1000)
so a drained wallet is noticed before sign-ins start failing. A
provider failure at `/api/auth/otp/request` now returns a clean 502
with retryable copy instead of an unhandled 500. Two new env vars
(`TERMII_CHANNEL`, `TERMII_BALANCE_WARN`) documented in both
templates; `scripts/check-termii.ts` proves the contract offline
(19 checks: request shape, dnd default, retry policy, 4xx no-retry,
200-with-non-ok-code rejection, balance warning, provider selection
precedence) and doubles as a `--live --to=080…` probe for key
validation. `OTP_DEV_MODE=true` still forces the dev provider
regardless of `SMS_PROVIDER` — flipping to production is:
`SMS_PROVIDER=termii` + real `TERMII_API_KEY`/`TERMII_SENDER_ID` +
`OTP_DEV_MODE=false`.
**Why:** user request ("let's work on a real OTP system"). The OTP
core (hashed codes, 10-min TTL, 5-attempt cap, atomic consume, phone
+ IP rate limits, CSRF origin check) was already spec-grade; the gap
was the delivery leg. Nigeria-specific: a large share of mobile
lines have DND active and the generic promo route silently drops to
them — for sign-in codes that is broken delivery, not degraded. The
DND route needs one-time activation on the Termii account (support
request) and costs more per SMS (reported ₦5.5–8 vs ₦3.5–5 generic,
Sep-2026 figures); failing loudly during setup beats silently
undelivered OTPs in production, hence dnd-by-default.
