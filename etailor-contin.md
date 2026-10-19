# E-Tailor — Continuation & Status Document

> **Purpose:** single-file handoff for future sessions. What has been done, what is
> left, and the operational knowledge you should not have to relearn.
> **Last updated:** 2026-10-19 · **Repo:** github.com/Haematite979/e-tailor ·
> **State:** local `main` == `origin/main` == `68c9780`, tree clean, Steps 1–16 done.

---

## 1. Project snapshot

A Nigerian e-tailoring marketplace (spec: `upload/E-Tailoring-Build-Spec.md`, 639 lines):
customers order from tailor studios, money moves through **Paystack escrow** with a
double-entry **ledger**, hand-over codes confirm delivery, disputes get admin rulings,
tailors withdraw via **Paystack transfers**, and admins run the whole platform
(GMV dashboard, moderation, coupons, fees, exports).

- **Stack:** Next.js 16 (App Router, standalone output) · TypeScript · Tailwind 4 ·
  shadcn/Radix · Prisma 6 on **SQLite** (user-confirmed launch target, D-001) ·
  NextAuth v4 phone-OTP credentials · SSE for chat/notifications · Vaul, no other
  heavy runtime deps.
- **Where the docs live:**
  - `README.md` — one section per step, how-to-run, per-feature notes.
  - `DECISIONS.md` — **D-001 … D-095** (95 numbered decisions + lessons).
  - `worklog.md` — Tasks 1–23(+23-b): per-step work logs, bugs found, verification.
  - `etailor-contin.md` — this file.

---

## 2. Done — Steps 1–16 of the spec's 17-step build order

| Step | Delivered | Commit |
|---|---|---|
| 1–4 | Scaffold + tokens/motion system, UI kit, Prisma schema + seed, auth/roles/RBAC (phone OTP, role switcher, `proxy.ts` gate + layout guards) | `adb5dc8` |
| 5 | Tailor onboarding wizard, KYC uploads (HMAC-signed admin-only URLs), verification queue | `1f00b65` |
| 6 | Listings CRUD (packages/addons), public storefronts, service pages | `c0d58d6` |
| 7 | Search (trigram typo-tolerant), filters, categories, nearby sorting, favourites | `a89f600` |
| 8 | Measurement profiles, per-tailor cart, checkout (address, delivery, coupon preview) | `7d426a1` |
| 9 | Payment provider interface + Paystack, **signed idempotent webhooks**, escrow ledger | `82ba23e` |
| 10 | Order lifecycle: quotes/counter-offers, milestones, fitting rounds, delivery codes, auto-release + SLA sweeps (cron routes) | `5e90aa2` |
| 11 | Chat (SSE realtime, guardrails) + notifications (in-app, email via Resend, SMS) | `04ed90a` |
| — | Re-skin: Spotify-inspired palette + Figtree typography | `7832270` |
| 12 | Reviews (verified-purchase) + performance scoring ladder (warn/suspend) | `ce0a809` |
| 13 | Payout rail: weekly sweeps, retries, stuck-recovery, earnings + statements + receipts | `df88685` |
| 14 | Disputes, evidence threads, admin rulings (partial/full refunds compose in the ledger) | `d67f092` |
| 15 | Admin platform layer: GMV dashboard, orders/ledger/payouts consoles, moderation, coupons (PROMO_EXPENSE top-up journal), editable fees, audit log, CSV exports | `530c89c` |
| 16 | SEO (robots/sitemap/OG/JSON-LD/canonicals), WCAG-AA contrast + focus fixes, 15-interaction motion audit, Lighthouse a11y/SEO 100, **23-test Playwright suite** incl. full product→payout chain | `2fd7bca` |

Everything is **pushed**. Demo sign-in (phone OTP, dev codes shown in UI):
`0800000001` admin · `0800000002` Amaka (tailor) · `08012345678` Ngozi (customer + tailor).

### Verification status (all green on the pristine re-seeded state)

- Check suites: **415 checks** — check-admin 125, check-payouts 94, check-disputes 78,
  check-order-flow 59, check-reviews 59 (`bun scripts/check-*.ts`).
- Playwright **23/23** against the production build (SEO, axe a11y, keyboard journeys,
  full WELCOME10 order → escrow → hand-over → release → payout → bank settle).
- Lighthouse: **a11y 100 + SEO 100** on all five public pages
  (records in `scripts/lighthouse/final-*.json`).
- Gates: `tsc` clean, `eslint` exit 0, motion audit clean (7 keyframes, no
  transition-all/scale(0)/ease-in).
- Archived (NOT regressions, don't fix): `check-payments.ts` (Step 9-era fixtures
  order from REQUESTED, refused by the Step 10 acceptance rule), `check-order.ts`
  (one-off inspector with a hardcoded pre-Step-13 order number).

---

## 3. What's left

### 3a. Step 17 — Deploy, env vars, webhooks, domains, monitoring, backups ← **NEXT**

Design presented, **awaiting user "go"** (nothing built yet). Plan as approved-pending:

1. **`src/lib/db.ts` hardening** — empirically verify SQLite pragmas (WAL,
   busy_timeout, FK), keep query logging dev-only.
2. **`/api/health`** — DB ping + ledger-balanced invariant + uploads writable;
   503 on failure; `no-store`.
3. **Sentry, runtime-only** — `src/instrumentation.ts` `register()` +
   `onRequestError`, dynamic import strictly behind `SENTRY_DSN`; no next.config
   or build changes. Client SDK deferred.
4. **Backups** — `scripts/backup.ts`: online `VACUUM INTO` + uploads tar +
   SHA-256 manifest + retention (7 daily / 4 weekly); Litestream documented as
   the continuous alternative.
5. **Restore drill** — `deploy/restore.sh`: restore to temp → `integrity_check` →
   row counts → ledger balance → boot restored DB on :3001 → hit `/api/health`.
6. **`deploy/Caddyfile`** — real domain (placeholder), auto-TLS, SSE no-buffering,
   security headers, optional Paystack IP allowlist (commented).
7. **systemd** — `deploy/e-tailor.service` (EnvironmentFile, Restart=always,
   sandbox hardening) + two timer units for the sweeps (every 15 min, curl +
   Bearer CRON_SECRET).
8. **Env contract** — `.env.production.example` covering all 24 `process.env`
   reads + `scripts/check-env.ts` drift guard + `deploy/gen-env.sh` secret generator.
9. **`deploy/OPERATIONS.md`** — go-live checklist (DNS→TLS→env→Paystack live keys
   + both webhook URLs→timers→backups→uptime→Sentry), secret rotation, incident
   playbook, Postgres graduation appendix.

Planned decisions D-096…D-104. Two scope calls already made: schema stays
`db push`-based for launch (migrate documented as the Postgres path);
`PAYSTACK_PUBLIC_KEY` is documented as reserved (read nowhere today — checkout
initializes server-side).

### 3b. Deferred / recorded, not built (do NOT silently "fix" these)

- `/help` and `/legal` pages — deliberately deferred (D-095).
- `recharts` wrapper + `framer-motion` — zero-use deps, recorded not removed (D-095).
- Client-side Sentry SDK — deferred behind the runtime-only server Sentry.
- `PAYSTACK_PUBLIC_KEY` — reserved, unused.
- Postgres graduation (D-001): point `DATABASE_URL` at Postgres, `prisma migrate`,
  swap LIKE search for FTS — documented path, not launch work.
- Phase 2 backlog (spec Section 14): job board/bidding, courier API, fabric
  marketplace, tailor subscriptions, video consultations, loyalty points,
  multi-language UI.

---

## 4. Operational knowledge (gotchas already paid for)

- **Production server does NOT auto-load `.env`** — run
  `bun --env-file=.env .next/standalone/server.js` (found via OTP 500s:
  every request threw "OTP_PEPPER is not set").
- **Sandbox resets** can empty the SQLite file and strip `.env` — re-run
  `bun prisma/db push` equivalent (`bun run db:push`), `bun prisma/seed.ts`,
  and rebuild the env (NEXTAUTH_SECRET/URL, OTP_PEPPER, CRON_SECRET).
- **Mandatory env for a running app:** DATABASE_URL, NEXTAUTH_SECRET, NEXTAUTH_URL,
  OTP_PEPPER; CRON_SECRET before scheduling sweeps. Full annotated list:
  `.env.example`.
- **Empty PAYSTACK_SECRET_KEY ⇒ dev simulator** (`/dev/pay`, `/dev/payout`) — the
  gate is key presence, NOT NODE_ENV, so the production build runs the full payment
  journey without keys. Same pattern for OTP (`OTP_DEV_MODE`) and SMS.
- **Never call `logAudit` inside a `$transaction`** — it writes through the global
  client and deadlocks on SQLite's write lock (D-081 lesson). Write first, audit
  post-commit.
- **React 19 hoists SVG `<title>`** as document metadata — SSR renders it empty;
  use aria-labels on bars (D-079 lesson).
- **E2E session traps:** OTP rate limits (1/phone/60s, 10/IP/hour in-memory) —
  global-setup signs in once per role with storageState in `.auth/`, reused only
  when < 20 min old AND re-verified signed-in, because **a re-seed rotates user ids
  and silently invalidates JWT sessions** (axe passes on signed-out redirects;
  only the noindex meta check catches it).
- **Schema workflow:** no migrations dir by convention — `db push` only
  (D-002: Json repr on both SQLite and Postgres).
- **Pushing to GitHub:** PAT supplied in chat; use a one-shot URL
  (`git push https://x-access-token:<PAT>@github.com/Haematite979/e-tailor.git main`)
  so the credential is never written to `.git/config`; then fetch with explicit
  refspec to sync `refs/remotes/origin/main`.
- **Sandbox fragility:** dev server gets reaped; five Chromium daemons once
  exhausted the OS thread budget (Turbopack panic) — close idle browser sessions,
  restart with the double-fork pattern; cookies survive restarts.

---

## 5. How to resume

```bash
cd /home/z/my-project
bun install                          # deps
bun run db:push && bun prisma/seed.ts# fresh demo state (re-seed rotates user ids!)
bun run dev                          # dev server :3000 (tee dev.log)

# production build + run
bun run build                        # next build + standalone assets
bun --env-file=.env run start        # NODE_ENV=production standalone server

# verification wall
bun scripts/check-admin.ts           # 125
bun scripts/check-payouts.ts         # 94
bun scripts/check-disputes.ts        # 78
bun scripts/check-order-flow.ts      # 59
bun scripts/check-reviews.ts         # 59
bunx playwright test                 # 23 (production build must be up)
bun scripts/run-sweeps.ts            # manual sweep runner (needs CRON_SECRET)
```

**Next action:** user says **go** → execute the Step 17 plan in §3a (start with
`db.ts` hardening + `/api/health`), then run the full regression wall, write
DECISIONS D-096…D-104, README Step 17 section, worklog Task 24, commit + push.
