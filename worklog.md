# Worklog

---
Task ID: 1
Agent: Super Z (main agent)
Task: E-Tailoring marketplace — Steps 1–3 of the build spec (scaffold + design tokens/layout shell, UI kit, Prisma schema + seed), followed by the Section 15 self-review.

Work Log:
- Read the full build spec (E-Tailoring-Build-Spec.md, 639 lines) and initialized the fullstack environment (Next.js 16 + Tailwind 4 + shadcn inventory).
- Verified empirically that Prisma 6.19 on SQLite supports enums and Json (scalar lists are NOT supported) — shaped the schema strategy (DECISIONS.md D-001/D-002).
- Step 1: rewrote `src/app/globals.css` with the Section 6 tokens (light + `[data-theme="dark"]`), Tailwind v4 `@theme inline` mapping, motion primitives (`.pressable`, `.hover-lift`, `.rise`, `.stagger`, skeleton shimmer, btn loading crossfade, dialog/drawer/popover/tooltip data-state transitions with `@starting-style` + `data-starting-style`, tabs clip-path), `hoverfine` custom variant, reduced-motion handling, focus-visible baseline.
- Step 1: `layout.tsx` with Fraunces + Geist via next/font, ThemeProvider (next-themes, `attribute="data-theme"`), skip link, sticky-footer shell; `site-header.tsx` (mobile nav in a Vaul drawer), `site-footer.tsx`, `theme-toggle.tsx`, `logo.tsx`; `lib/format.ts` (integer-only money formatting/parsing, bps, ratings).
- Step 2: rebuilt the kit to spec — `button.tsx` (4 variants, sm/md/lg ≥44px, press scale 160ms, hoverfine-gated hovers, loading blur crossfade with stable width, aria-busy), `input.tsx`, `label.tsx`, `field.tsx` (aria-describedby/aria-invalid wiring), `dialog.tsx` (centered, 200/150ms, aria-modal), `drawer.tsx` (Vaul, direction-aware closed transforms, safe-area footer), `popover.tsx` (origin-aware 150/125ms), `tooltip.tsx` (125ms, delay-first/skip-delay), `tabs.tsx` (duplicate-layer + animated clip-path, data-keyboard disables transition, MutationObserver + ResizeObserver measuring), `card.tsx` (+InteractiveCard), `skeleton.tsx`, `sonner.tsx` (tokenized).
- Step 2 extras: `save-button.tsx` (optimistic heart with transition pulse), hold-to-confirm pattern demo (Section 8 clip-path fill, linear rAF hold, 200ms ease-out release, instant keyboard confirm).
- Step 3: `prisma/schema.prisma` faithful to Section 4 (all models/enums/relations; Json for sketch's String[] lists; indexes; onDelete policy — financial records Restrict); fixed Dispute field collision, Coupon relation wiring, Message.orderId back-relation; `prisma/seed.ts` (8 categories w/ measurementFields, 6 users, 3 ACTIVE + 1 PENDING_REVIEW tailors with KYC/bank, 7 listings w/ packages+addons in kobo, 9 portfolio items, measurement profiles, address, WELCOME10 coupon); generated 7 fabric-textured SVG placeholders (`scripts/gen-portfolio-placeholders.ts`); db:push + db:seed green.
- Homepage `/`: hero + search (client component after RSC onSubmit error), DB-driven categories strip and top-rated tailors with Suspense skeletons, how-it-works stagger, and the UI kit playground.
- Verification loop: fixed `@custom-variant hoverfine` block syntax; fixed `.pressable` being overridden by Tailwind transition utilities (cascade-layer conflict — .pressable now owns the transition list); added aria-modal to dialog/drawer; fixed Field hint/error describedBy; removed dead toast system (toaster/toast/use-toast); lint clean; removed all `transition-all` from src/ including untouched library inventory (switch, navigation-menu, input-otp, progress, accordion, sidebar).
- Browser-verified with agent-browser: DB content renders (3 tailors sorted by rating, 8 categories), button transitions use the exact spec curve, tabs clip-path animates on click and is instant on keyboard arrows (data-keyboard=true → transition-duration 0s), popover origin-aware 150ms, dialog focus/ESC/aria, drawer Vaul physics, dark-mode token switch + persistence, blur validation with aria wiring, toast, loading button (aria-busy + disabled + stable width + crossfade), optimistic save, mobile 390px (2-col grid, 44px targets, hamburger drawer, no horizontal scroll), zero page errors/hydration warnings.
- Docs: README (assumptions per Section 17), DECISIONS.md (D-001…D-013 + open questions for Steps 4/9).

Stage Summary:
- Deliverables: scaffolded marketplace shell with spec-exact tokens/motion system; 12-component UI kit verified against Sections 7–12; complete Prisma schema + seed (SQLite dev, Postgres-ready); homepage proving everything end-to-end at `/`.
- Key decisions logged: SQLite/Json dev adaptations (D-001/D-002 — flagged for user confirmation before Step 4), Vaul native 500ms drawer (D-006), constant-motion exceptions (D-007), .pressable cascade rule (D-009).
- Verification artifacts: scripts/verify-01..04 screenshots; lint clean; dev.log all 200s; motion audit greps show zero transition-all/scale(0)/ease-in in shipped code.
- Next: Step 4 (auth, roles, RBAC) pending user "continue"; open questions on OTP provider and platform-commission storage location queued for Steps 4/9.

---

Task ID: 2
Agent: Super Z (main agent)
Task: User asked whether the platform can run on SQLite when self-hosting — answer + record the decision.

Work Log:
- Verified workspace state: Steps 1–3 complete (Task 1); schema runs on SQLite (db/custom.db) using real Prisma enums + Json — both verified empirically on Prisma 6.x/SQLite during Task 1 (db push + seed green).
- Answered the hosting question: SQLite self-hosting works on persistent-disk hosts (VPS / Fly.io volume / Railway / Render); classic serverless (Vercel functions) will not work — ephemeral filesystem. Build already outputs a standalone server (.next/standalone/server.js) + Caddyfile, so VPS-style hosting is the natural target.
- Updated DECISIONS.md: D-001 amended — SQLite is now the user-confirmed launch hosting target (Postgres graduation path preserved; deployment hardening queued: WAL/busy_timeout/FK pragmas, Litestream or VACUUM INTO backups, prisma migrate deploy, absolute file path on persistent volume). D-002 resolved — Json representation stays on both SQLite and Postgres; no migration needed either way.
- Added open question for the search step: Postgres FTS/trigram assumption → LIKE-based search on SQLite at launch scale.

Stage Summary:
- SQLite hosting confirmed by the user and recorded; no code changes required — the current schema already runs on SQLite as-is.
- Awaiting "continue" for Step 4 (auth, roles, RBAC).

---

Task ID: 3
Agent: Super Z (main agent)
Task: Step 4 of the build spec — auth, roles, role switching, protected routes, RBAC helpers — followed by the Section 15 self-review.

Work Log:
- Re-read the full spec (639 lines); confirmed Step 4 scope from Section 14 and auth requirements from Sections 1/3.1/13.
- Schema: added `OtpCode` (hashed codes, expiry, attempts; D-015) + phones for all seeded users; Ngozi is now CUSTOMER+TAILOR with a DRAFT studio (dual-role demo for the spec 3.1 switcher); reseeded.
- Env: generated NEXTAUTH_SECRET + OTP_PEPPER, added NEXTAUTH_URL/OTP_DEV_MODE; wrote .env.example.
- Libs: `otp.ts` (sha256+pepper hashing, single active code, atomic consume via updateMany, 5-attempt cap), `phone.ts` (client-safe NG normalization), `sms.ts` (SmsProvider interface: DevSmsProvider + TermiiSmsProvider wired), `rate-limit.ts` (in-memory fixed windows; D-018).
- NextAuth v4: Credentials provider id `phone-otp` (find-or-create user, P2002 race handling, signup AuditLog), JWT strategy — token carries identity only, roles always re-read from DB (D-016); type augmentation for session user id/phone; `[...nextauth]` route + `/api/auth/otp/request` (zod, same-origin check, 3 rate-limit tiers).
- RBAC: `rbac.ts` — getCurrentUser (session→DB, deleted-user safe), requireUser, guardRole, roleHome, getActiveRole (cookie validated against DB), safeNextPath (open-redirect guard). `switchRoleAction` server action sets the httpOnly `active_role` cookie (D-017).
- `src/proxy.ts` (Next 16 middleware rename): coarse token gate for /account|/studio|/admin with callbackUrl (D-019); layouts enforce roles against the DB.
- Sign-in UX: `/signin` 2-step form (phone → 6-digit one-time-code input), `.form-step` direction-aware 200ms ease-out slide (reduced-motion: fade only), inline blur validation + aria wiring via Field, 60s resend countdown, dev-code chip (click to fill), demo-account chips (dev only), callbackUrl validated server-side; `/after-signin` bounce lands users by active role.
- Header: server-rendered, session-aware; AccountMenu dropdown (role links, "Viewing as" switcher when multi-role, sign-out via next-auth client), MobileMenu drawer with the same; fake unread-messages button removed (dead UI); "Become a tailor" → /studio/onboarding.
- Protected areas: /account (profile + real counts), /studio (dashboard: status badge, verified, rating, response time, capacity, listing counts), /studio/onboarding (wizard preview for any signed-in user; "already a tailor" state), /admin (8 live stat cards incl. KYC queue). Non-tailors hitting /studio are pointed to onboarding; wrong-role /admin gets the ForbiddenCard.
- Bugs found & fixed during verification: (1) client called signIn("credentials") but the provider id is "phone-otp" → NextAuth's provider-not-found redirect loop — fixed the id; (2) signOut/getToken aren't exported server-side in v4.24.13 — signOut via next-auth/react in the client menus, getToken from next-auth/jwt in proxy; (3) `_count.measurementProfiles` wrong relation name → `measurements`; (4) removed accidental duplicate lucide import; (5) pre-existing React 19 useRef type errors in save-button/ui-kit-demo fixed (explicit undefined); (6) added data-scroll-behavior to <html> to silence Next warning.
- Browser-verified with agent-browser: OTP request (rate-limit 429 on 2nd, bad-phone 400, cross-origin 403 via curl); sign-in as Amaka → lands /studio with real data; admin → /admin with correct live counts (6 users / 3 active / 1 pending / 1 KYC / 7 listings / 0 orders / 1 coupon / 0 suspended); tailor hitting /admin → forbidden card; Ngozi dual-role: switcher appears, "Switch to Tailor" → /studio, "Viewing as Tailor" persists across reload and drives next sign-in landing; new phone 08099988877 → auto-signup, audit log row, lands /account; wrong code → inline error, correct code still works after; Enter-key form submission; mobile 390px drawer (nav + switcher + 44px targets); zero page errors; no 500s in dev.log; lint clean; motion audit clean (no transition-all/scale(0)/ease-in in code).
- Docs: DECISIONS.md D-014…D-019 + updated open questions (SMS provider choice + captcha deferred to launch); README auth section + structure + build order; screenshots verify-05…09.

Stage Summary:
- Deliverables: working phone-OTP auth (dev delivery, Termii ready), role-aware header with the spec 3.1 switcher, DB-backed RBAC on /account, /studio, /admin (+ onboarding preview), proxy gate, rate limiting, audit-logged signups.
- Key decisions logged: D-014 phone-OTP-first (email/Google deferred — no keys), D-015 OtpCode table (flagged: data-model addition), D-016 JWT=identity/DB=roles, D-017 active_role cookie switcher, D-018 in-memory rate limits, D-019 proxy coarse gate.
- Verification artifacts: scripts/verify-05..09 screenshots; tsc clean for all Step 4 code (pre-existing template inventory errors documented); lint clean.
- Next: Step 5 (tailor onboarding wizard + KYC + admin verification queue) pending user "continue".

---
Task ID: 4
Agent: Super Z (main agent)
Task: User asked what the "Bad origin" error means — diagnosed it as the Step 4 origin check rejecting requests made through the dev preview gateway; fixed all proxy-related origin issues and re-verified.

Work Log:
- Reproduced: POST /api/auth/otp/request with the preview domain's Origin returned 403 {"error":"Bad origin"} — our own CSRF same-origin check (origin.host vs host header).
- Diagnosed the proxy chain with a temporary header-echo route (deleted after use): the preview gateway (preview-chat-<session>.space-z.ai → Alibaba FC → localhost:3000) rewrites host/x-forwarded-host to its internal fcapp.run host and passes the real public subdomain only in custom `abc` / `x-session-id` headers. Also found: Next dev warned "Cross origin request detected … /_next/*", Server Actions (role switcher) would abort on origin mismatch, and signOut({callbackUrl:"/"}) redirected to the absolute NEXTAUTH_URL host (localhost — unreachable from the user's browser through the preview).
- Fixes (DECISIONS.md D-020): (1) next.config.ts — allowedDevOrigins: ["*.space-z.ai"] + experimental.serverActions.allowedOrigins: ["*.space-z.ai"]; (2) OTP route sameOrigin made proxy-aware — trusts host, x-forwarded-host (Caddy/prod), NEXTAUTH_URL host, the gateway's exact-session abc header, preview-<x-session-id>, and an optional ALLOWED_ORIGIN_HOSTS env list with *.suffix wildcards; (3) both header menus sign out via signOut({redirect:false}) + window.location.assign("/") to stay on the current origin.
- Verified by curl matrix: localhost origin 200; simulated gateway request (preview Origin + abc header) 200; evil.example.com 403; attacker on a DIFFERENT preview subdomain with our abc 403 (CSRF defense intact). /_next/* asset through the real gateway 200 with zero cross-origin warnings in dev.log after restart.
- Verified end-to-end in a real browser via the public preview URL: OTP request succeeds (was the failing step), sign-in as Amaka → /studio, sign-in as Ngozi → /account, "Switch to Tailor" server action works → /studio ("Ngozi Cuts"), sign-out stays on the preview domain (was dumping users on localhost). Zero page errors. tsc + eslint clean on all changed files.
- Artifacts: scripts/verify-10-preview-signin.png; DECISIONS.md D-020; temp echo route removed.

Stage Summary:
- "Bad origin" explained and eliminated for all legitimate access paths (preview gateway, localhost, future Caddy production) while keeping the CSRF check strict against foreign origins and cross-preview attackers.
- Step 5 (tailor onboarding wizard + KYC + admin verification queue) remains pending user "continue".
