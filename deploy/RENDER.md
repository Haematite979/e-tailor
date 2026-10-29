# Fitisha on Render

The Render counterpart of `deploy/OPERATIONS.md` (the VM/VPS runbook). Same
codebase, same env contract (`.env.production.example`), same operational
invariants — different primitives. `render.yaml` at the repo root defines the
whole thing as a Blueprint (D-105); the database is **Supabase PostgreSQL**
(D-106 — runbook: `deploy/SUPABASE.md`).

```
            ┌──────────────────────────────┐
 internet ──┤ Render edge (TLS, proxy)     │  *.onrender.com or custom domain
            └──────────┬───────────────────┘
                       └── bun .next/standalone/server.js (web service,
                            health-checked at /api/health)
                                 │
              ┌────────────────┴────────────────┐
              ▼                                 ▼
     Supabase PostgreSQL              /data/uploads/ + /data/backups/
     (session pooler, external)       (persistent disk, 3 GB)
   cron ×2 ── order-sweeps + payout-sweep every 15 min over HTTP
              (CRON_SECRET-guarded, same routes as run-sweeps.ts)
```

| VM runbook concept | Render equivalent |
|---|---|
| systemd `e-tailor.service`, `Restart=always` | Render supervises the process; crashed instances restart |
| Caddy (auto-TLS, security headers, SSE passthrough) | Render edge: automatic TLS (incl. custom domains), streaming/SSE passthrough, global CDN |
| `EnvironmentFile=.env` | Environment tab in the dashboard (or `envVars` in render.yaml) |
| systemd sweep timers (`*:0/15`) | the two cron services in render.yaml |
| nightly backup timer | Supabase's backups + disk snapshots for uploads + manual `bun scripts/backup.ts` via Shell (§5) |
| `journalctl` | dashboard Logs (per service) |
| VM `/data` volume | the `e-tailor-data` persistent disk mounted at `/data` |

What deliberately does **not** carry over: the Caddyfile (Render's edge
already does TLS/proxy/SSE; its security headers are baked into
`next.config.ts` responses), and the five systemd units.

---

## 0. Free tier vs paid tier (read first)

There are two Render paths for this app. The blueprint at the repo root
is currently the **FREE-tier** variant (D-108):

| | Paid (`0.5c-512mb` + disk) | Free (current blueprint) |
|---|---|---|
| Uploads | persistent disk `/data/uploads` | **Supabase Storage** (`STORAGE_PROVIDER=supabase`, D-108) |
| Migrations | `preDeployCommand` on every deploy | **paid-only** — run `bunx prisma migrate deploy --schema prisma/schema.postgres.prisma` ONCE locally against the Supabase session-pooler URL before first sync |
| Seeding | service → Shell → `bun prisma/seed.ts` | **no Shell on free** — run `bun prisma/seed.ts` locally with `DATABASE_URL` pointed at Supabase |
| Sweeps | two Render cron services | **Render cron has no free plan** — cron-job.org (free), §3 |
| Sleeps | never | after 15 min idle — keep-alive pinger every 10 min (§3); a missed ping only delays webhooks (Paystack retries ≤ 72 h) |
| Health probe | disk write round-trip | Supabase upload+read+delete probe (same `/api/health` contract) |

Free-tier prerequisites (once, before the first sync):

1. Supabase project (`deploy/SUPABASE.md` §1) + connection string (§2).
2. **Two Storage buckets** — Supabase dashboard → Storage → New bucket:
   `e-tailor-public` (**tick** "Public bucket" — public reads) and
   `e-tailor-private` (leave it private). Object paths mirror the
   disk layout (`<kind>/<name>`), but every read still flows through the
   app's `/api/files/*` permission layer — bucket URLs are never exposed.
3. Grab **Project URL** + **service_role key** (Project Settings → API)
   for the blueprint prompts `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`
   (server-side only — the service_role key bypasses row-level security).
4. `bunx prisma migrate deploy --schema prisma/schema.postgres.prisma`
   locally (DATABASE_URL = session pooler).
5. Optionally seed locally (see §2).

Switching back to the paid tier later: attach a disk, set
`STORAGE_PROVIDER=disk` (+ `UPLOAD_DIR=/data/uploads`), add the two cron
services from git history — no code changes, the provider seam (D-022)
absorbs it. Existing Supabase-Storage objects do NOT migrate themselves:
copy them (dashboard download / `mc`-style S3 tool) into `/data/uploads`
if any were created on free before switching.

## 1. Deploy (first time)

1. **Push** this repo to GitHub (done — `main`).
2. Render Dashboard → **New + → Blueprint** → select the `e-tailor` repo.
   Render reads `render.yaml` and proposes: one web service (the FREE
   blueprint has no cron services — sweeps run via cron-job.org, §3).
3. Fill the prompted secrets (`sync: false` values):
   - `DATABASE_URL` → the **Supabase session-pooler URL** — create the
     project first and paste the exact string from **SUPABASE.md §2**
     (never the transaction-pooler or IPv6-only direct URL)
   - `NEXTAUTH_URL` → `https://e-tailor.onrender.com` (adjust if Render
     suffixes the subdomain; update again when you add a custom domain)
   - `CRON_SECRET` → generate once (`openssl rand -hex 32`); on the FREE
     blueprint it is prompted once (the web service) and the same value
     goes into the cron-job.org Bearer headers (§3); on PAID, paste the
     **same value in all three prompts** (web + both cron jobs)
   - `PAYSTACK_SECRET_KEY` → leave empty for a staging boot (dev simulator
     stands in, D-gap: key presence gates it, not NODE_ENV); LIVE key
     before real orders
   - `SENTRY_DSN` → empty is fine (runtime-only, zero footprint, D-098)
   - `SUPABASE_URL` → Project URL from Supabase Project Settings → API
     (e.g. `https://<ref>.supabase.co`)
   - `SUPABASE_SERVICE_ROLE_KEY` → the **service_role** key from the same
     page — server-side only, never the anon key
4. **Apply.** Build ≈ 3–6 min (`bun install` → `prisma generate --schema
   prisma/schema.postgres.prisma` → `next build`). On the FREE tier there
   is no `preDeployCommand` — migrations were applied locally in §0 step 4.
   The build logs will show two benign warnings —
   `[categories] prerender skipped` and `[sitemap] catalogue queries
   unavailable` — because the build runs **without the DB**; both routes
   are DB-tolerant since D-105 and fill in at request time.
5. Verify: `https://<your-subdomain>.onrender.com/api/health` → **200**
   `{"status":"ok", …}`. This checks DB reachability (Supabase), the
   ledger-balance invariant, and storage writability — a money tripwire,
   not a ping. The health check also pings Supabase every few seconds,
   which keeps a free-tier project from ever hitting the 7-day
   inactivity pause (SUPABASE.md §8).

**Why the web service must be a paid plan:** persistent disks don't attach
to free instances, and free web services spin down after 15 min of
inactivity — a sleeping server **misses Paystack webhooks** (stuck orders,
missing escrow posts). Free tier = not viable for this app. Cost at the
blueprint defaults: web `0.5c-512mb` ≈ $7/mo + 3 GB disk ≈ $0.75/mo + cron
on the free instance-hour allowance ≈ $0 + Supabase $0 (free/staging) or
$25/mo (Pro/production — SUPABASE.md §8) → **≈ $8/mo staging, ≈ $33/mo
production**.

**If you create the web service manually** (New + → Web Service instead of
the Blueprint): set Build Command to exactly `bun install && bun run build`
and Start Command to `bun .next/standalone/server.js`, and add the env
vars from §10. Since D-107 the build self-generates the right Prisma
client by sniffing `DATABASE_URL`. A bare `next build` / `npm run build`
with no generate step dies with
`Error: Failed to collect page data for /api/…` — that error means the
Prisma client was never generated (a missing build step, not a code bug).

## 2. First boot: data

Migrations were applied **locally** on the free tier (§0 step 4 —
`preDeployCommand` is paid-only; on paid, it runs `prisma migrate deploy
--schema prisma/schema.postgres.prisma` on every deploy — committed
migrations only, D-106; no more `db push`). The database starts
**empty**: no categories, no tailors, no users. Choose one:

- **Demo state (free tier)** — run the seed locally with `DATABASE_URL`
  pointed at the Supabase session pooler: `bunx prisma migrate deploy
  --schema prisma/schema.postgres.prisma` (idempotent) then
  `bun prisma/seed.ts`. This is
  the full demo catalogue + the three demo accounts (`0800000001` admin,
  `0800000002` Amaka, `08012345678` Ngozi). ⚠️ Re-running the seed rotates
  user ids and invalidates existing sign-in sessions — run it once.
  (For one-shot automation, uncomment `initialDeployHook` in render.yaml
  *before* the first sync.)
- **Real launch** — leave it empty; sign up via phone OTP, onboard tailors
  through `/studio/onboarding`, verify them in `/admin/kyc`. Seed the
  categories table at minimum if you want the browse surface populated —
  `bun prisma/seed.ts` then delete the demo users/listings you don't want,
  or write a trimmed seed.

## 3. Cron jobs

Two sweep routes must fire every 15 min. On the **FREE tier** there are
no Render cron services — use **cron-job.org** (free): create three jobs,
each a GET with header `Authorization: Bearer <CRON_SECRET>` (Jobs →
Advanced → Headers), pointing at `https://<your-subdomain>.onrender.com`:

| cron-job.org job | URL | Schedule |
|---|---|---|
| keep-alive | `/api/health` | every 10 min (prevents the 15-min sleep) |
| order sweeps | `/api/cron/order-sweeps` | every 15 min |
| payout sweep | `/api/cron/payout-sweep` | every 15 min |

Non-2xx marks the run failed in cron-job.org's history — alert there if
you care. Any external scheduler works the same way (GitHub Actions,
UptimeRobot) — the routes only need the Bearer secret.

On the **PAID tier**, two Render cron services mirror the systemd timers
(`*/15 * * * *`), equivalent to the cron-job.org sweep jobs above:

| Service | Route | Does |
|---|---|---|
| `e-tailor-sweep-orders` | `/api/cron/order-sweeps` | escrow auto-release, SLA expiry, due-soon reminders, performance ladder |
| `e-tailor-sweep-payouts` | `/api/cron/payout-sweep` | weekly payout sweeps, retries, stuck-reservation recovery |

They run `bun -e` fetch one-liners against the web service's host with the
shared `CRON_SECRET`. Logs land in each cron service's **Logs** tab — each
run prints the HTTP status; non-2xx exits non-zero so failures are visible.
If the dashboard ever rejects `plan: free` for cron jobs, switch both to
`0.5c-512mb` (≈ $1/mo total at this cadence). External schedulers
(cron-job.org, GitHub Actions, UptimeRobot) work identically if you ever
want them instead — the routes only need the Bearer secret.

## 4. Paystack

Both webhook URLs must be registered in the Paystack dashboard
(Settings → API Keys & Webhooks), pointing at the Render origin:

- `https://<your-origin>/api/webhooks/paystack` (charges → escrow)
- `https://<your-origin>/api/webhooks/payouts` (transfers)

Signature verification is HMAC-SHA512 with the live secret key, timing-safe,
idempotent by reference, amount-checked — unchanged from the VM path.
Paystack retries failed deliveries, and spin-up/cold-start gaps are the main
risk (paid plan = always on). The Caddyfile's commented IP-allowlist idea
has no Render equivalent below the Scale workspace plan — the signature
check is the real gate.

## 5. Backups & restore

Two layers (different from the VM's nightly timer — **cron services can't
reach the disk**, it attaches to exactly one service):

1. **Render disk snapshots** — automatic, once every 24h, retained ≥ 7 days,
   encrypted. Restore = service → Disk → snapshot → *restore* (whole-disk;
   changes after the snapshot are lost; the service restarts into the
   restored state). This is the scheduled layer.
2. **Portable artifacts, on demand** — service → **Shell**:
   ```
   bun scripts/backup.ts        # dialect-branched (D-106): pg_dump
                                 # --format=custom against Supabase
                                 # (honest SKIPPED if pg_dump is absent
                                 # on the host) + uploads tar +
                                 # SHA-256 manifest into /data/backups
   bun scripts/verify-backup.ts /data/backups/<newest>.db
   ```
   Do this before every upgrade and whenever you want an off-platform copy
   (`render ssh` + `scp`, or any S3-push wrapper — adding an upload step to
   `scripts/backup.ts` is the recorded seam for true offsite backups).
   The Supabase-side layers (managed snapshots on Pro, `pg_restore`
   drill) are **`deploy/SUPABASE.md` §7** — `pg_dump` runs fine from
   your laptop against the session-pooler URL if the Shell lacks it.

**Restore drill** (do once after first deploy): snapshot-restore is
all-or-nothing, so drill the file path instead — Shell:
`bun scripts/verify-backup.ts <db>` then follow `deploy/restore.sh`'s
sequence on a scratch copy. The manifest's ledger-balance invariant tells
you which artifacts are trustworthy.

## 6. Custom domain

Dashboard → service → **Settings → Custom Domains** → add
`fitisha.com` (or `www.fitisha.com`) → point the DNS CNAME/A records as
instructed → TLS issues automatically. Then: update `NEXTAUTH_URL` to the
new origin (Environment tab) → deploy (or restart) → update **both**
Paystack webhook URLs. The OTP same-origin check follows `NEXTAUTH_URL`,
so nothing else needs `ALLOWED_ORIGIN_HOSTS` on Render (no host-rewriting
proxy in front).

## 7. Upgrades & rollback

- **Upgrade**: `git push` to `main` → Render builds and runs
  `preDeployCommand` (schema push) automatically. Expect **~30–60s of
  downtime per deploy** — with a disk attached, Render stops the old
  instance before starting the new one (single-instance by design; see §9).
  Take a Shell backup first when the change touches money paths.
- **Rollback**: service → Deploys → older deploy → **Roll back** (code).
  Schema pushes are additive in practice; if a schema rollback is ever
  needed, restore the pre-upgrade backup artifact (§5) — same as the VM.

## 8. Monitoring

- `SENTRY_DSN` in the Environment tab → runtime-only Sentry wakes up
  (D-098); empty = zero footprint.
- External uptime monitor → `https://<origin>/api/health`, alert on ≠ 200.
  The endpoint fails (503) on DB trouble, ledger imbalance, or an
  unwritable uploads dir — money-integrity signals, not just liveness.
- Render's in-dashboard metrics (CPU/memory) + the two cron Logs tabs.

## 9. Limitations, costs, escape hatches

- **Single instance, by design** — SQLite is single-writer and the disk
  attaches to one service; the app already assumes one process (in-memory
  rate limiter, SSE fan-out — D-018/D-052/D-100). Scaling out = the
  Postgres graduation path in `deploy/OPERATIONS.md` §10, unchanged.
- **Free tier is not viable** — no disks (data wiped every deploy) +
  15-min spin-down (missed webhooks). Paid web is a hard requirement.
- **Bun version is Render's, not ours** (unpinned on the native runtime).
  If a bun-related build/runtime issue ever appears, switch the web service
  to `runtime: docker` with a `FROM oven/bun:1` image — no app changes.
- **ipAllowList** (e.g. Paystack IPs only) requires a Scale workspace;
  HMAC signature verification is the actual security boundary either way.
- **Offsite backups** are manual today (§5) — the S3-upload seam in
  `scripts/backup.ts` is the follow-up if this becomes the primary host.
- Region is immutable; `frankfurt` is the closest to Nigeria of Render's
  regions (oregon/ohio/virginia/frankfurt/singapore).

## 10. Environment variables

The contract is `.env.production.example` (drift-checked by
`bun scripts/check-env.ts`). The blueprint sets the required subset; add
the rest in the dashboard **Environment** tab as needed — notable ones:
`SMS_PROVIDER=termii` + `TERMII_API_KEY`/`TERMII_SENDER_ID` (real SMS,
with `OTP_DEV_MODE=false`), `EMAIL_PROVIDER=resend` + `RESEND_API_KEY` +
`EMAIL_FROM`, `DEFAULT_COMMISSION_BPS`, `AUTORELEASE_HOURS`,
`ORDER_SLA_HOURS`, `PAYOUT_*`, `PERF_*`, `SENTRY_ENVIRONMENT`. Never set
`DEV_WEBHOOK_SECRET` in production. On the free tier the blueprint also
sets `STORAGE_PROVIDER=supabase` + `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY`
(D-108 — uploads live in Supabase Storage; bucket names default to
`e-tailor-public`/`e-tailor-private`).

## 11. Go-live checklist (staging → production)

The free-tier deploy ships in a deliberately **staging posture**:
`OTP_DEV_MODE=true` (codes shown in the UI + seeded quick-logins on
/signin) and an empty `PAYSTACK_SECRET_KEY` (the /dev/pay + /dev/payout
simulators stand in for real money). All of it is server-gated and
reverts automatically — nothing to delete, only env to set:

0. **Schema drift** — when the repo's Prisma schema has grown new tables
   since the last deploy (e.g. D-112's `CustomRequest`/`Bid`), push them
   to Supabase ONCE, locally, before deploying the new build:
   `npx prisma db push --schema prisma/schema.postgres.prisma` against
   the Supabase session-pooler `DATABASE_URL`. Additive tables are
   non-destructive; the demo seed (D-111) is untouched.
1. **Domain** — buy `fitisha.com` (unregistered as of 2026-10-24; the
   `.ng` alternative is fitisha.ng), then follow **§6**: DNS → Custom
   Domains → `NEXTAUTH_URL=https://fitisha.com` → restart → update both
   Paystack webhook URLs.
2. **Real SMS (Termii)** — `SMS_PROVIDER=termii`, `TERMII_API_KEY`,
   `TERMII_SENDER_ID=Fitisha` (11-char sender-ID limit; 7 used) and
   `OTP_DEV_MODE=false`. After this, codes only travel by SMS and the
   seeded quick-login buttons vanish from /signin (the accounts
   themselves still exist — see step 5).
3. **Real money (Paystack)** — set `PAYSTACK_SECRET_KEY` +
   `PAYSTACK_PUBLIC_KEY` (live keys from Settings → API Keys). The
   simulators 404 instantly (`isDevPayments()` = "no secret key") and
   the provider rail swaps to Paystack. Register the webhooks per **§4**
   and make one small real charge → escrow → release → payout cycle.
4. **Email (optional but recommended)** — `EMAIL_PROVIDER=resend`,
   `RESEND_API_KEY`, `EMAIL_FROM="Fitisha <notifications@fitisha.ng>"`.
5. **Demo data — DECIDED: keep as showcase content (D-111)** — the
   demo seed (9 users / 7 listings / 24 orders / 138 ledger lines,
   phones 0800000001/2 and 08012345678) stays for the soft launch so
   the marketplace opens populated instead of empty. Safe because
   money movement is bank-gated end to end: `createPayout` refuses a
   tailor without bank details and the weekly sweep skips them
   explicitly (`"<slug>: no bank"`) — demo escrow balances accrue but
   can never pay out until a real human completes KYC + bank details.
   Watch-item once real keys are live: a real customer CAN pay for a
   demo listing; unwind via the admin orders/disputes console (D-083)
   and onboard real tailors (/studio/onboarding) before paid
   marketing. The wipe option stays available for a harder cut later:
   `npx prisma migrate reset --schema prisma/schema.postgres.prisma`
   against the Supabase session-pooler URL, skip `prisma db seed`,
   onboard via /studio/onboarding.
6. **Verify the flip** —
   ```
   curl -s https://<origin>/api/health                      # all ok
   curl -s -X POST https://<origin>/api/auth/otp/request \
        -H 'content-type: application/json' \
        -d '{"phone":"<your-real-phone>"}'                  # no devCode in response
   curl -s -o /dev/null -w '%{http_code}' https://<origin>/dev/pay    # 404
   curl -s -o /dev/null -w '%{http_code}' https://<origin>/dev/payout # 404
   ```
   /signin must show no "Dev build" banner. cron-job.org jobs keep
   running unchanged (they only need CRON_SECRET, already set).
