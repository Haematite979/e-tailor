# E-Tailor Operations Runbook

Everything an operator needs to deploy, operate, and rescue this platform on a
single self-hosted VM. The app is Next.js (standalone output) + SQLite on a
persistent volume — one process, one database file, one front door.

```
            ┌─────────────┐
 internet ──┤   Caddy     │  :80/:443 — auto-TLS, security headers, SSE passthrough
            └──────┬──────┘
                   └── 127.0.0.1:3000 ── bun .next/standalone/server.js (systemd: e-tailor)
                                            │
                        ┌───────────────────┼─────────────────────┐
                        ▼                   ▼                     ▼
                 /data/custom.db     /data/uploads/        /data/backups/
                 (SQLite, WAL)       (portfolio + KYC)     (nightly snapshots)
```

All app-writable state lives under `/data` (the persistent volume). Everything
under `/opt/e-tailor` (code + build) is read-only at runtime — enforced by the
systemd sandbox (`ProtectSystem=strict`, `ReadWritePaths=/data`).

---

## 1. Go-live checklist

Work top to bottom; each step gates the next.

- [ ] **VM**: Ubuntu/Debian with a persistent volume mounted at `/data`; user
      `etailor` created; `bun` installed at `/usr/bin/bun` (symlink if needed).
- [ ] **DNS**: A/AAAA record for the domain (e.g. `etailor.example.com`) → VM IP.
- [ ] **Code**: `git clone` into `/opt/e-tailor`; `bun install`.
- [ ] **Database**: `DATABASE_URL=file:/data/custom.db` in `.env`, then
      `bun prisma db push --accept-data-loss && bun prisma/seed.ts`
      (seed only for a fresh demo; skip for an empty production DB).
- [ ] **Env**: `deploy/gen-env.sh /opt/e-tailor/.env && chmod 600 .env`, then
      fill every TODO (domain, Paystack/Termii/Resend keys).
      Validate: `bun scripts/check-env.ts` (contract, not values).
- [ ] **Build**: `bun run build` (produces `.next/standalone`).
- [ ] **Boot**: install + start the systemd units (§3); check
      `journalctl -u e-tailor -n 50` and `curl 127.0.0.1:3000/api/health` → 200.
- [ ] **Caddy**: edit `deploy/Caddyfile` (domain + ACME email), install to
      `/etc/caddy/Caddyfile`, `caddy validate --adapter caddyfile --config …`,
      `systemctl reload caddy`. Browse https://your-domain → TLS padlock,
      health 200 through the proxy.
- [ ] **Paystack**: set LIVE keys in `.env`; add BOTH webhook URLs in the
      Paystack dashboard (Settings → API Keys → Webhooks):
      `https://your-domain/api/webhooks/paystack`  (charges/escrow)
      `https://your-domain/api/webhooks/payouts`   (transfers)
      Test one end-to-end order in live mode before announcing.
- [ ] **Timers**: enable the sweep + backup timers (§3).
- [ ] **Backups**: confirm the first backup appears in `/data/backups` and run
      the restore drill once (§5) — a backup you have never restored is a hope.
- [ ] **Monitoring**: SENTRY_DSN in `.env` + restart (§6); point an external
      uptime monitor at `https://your-domain/api/health`, alert on ≠ 200.
- [ ] **Sign-in**: OTP_DEV_MODE=false, SMS_PROVIDER=termii with live keys —
      verify a real phone can sign in.

## 2. Environment variables

The contract is `.env.production.example` — every var the code can read,
annotated. `bun scripts/check-env.ts` fails if code and templates drift apart.

Generate the secret half: `deploy/gen-env.sh > env-skeleton` (never commit it;
`.env*` is gitignored except the examples).

## 3. systemd services + timers

```
sudo cp deploy/e-tailor*.service deploy/e-tailor*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now e-tailor
sudo systemctl enable --now e-tailor-sweep-orders.timer e-tailor-sweep-payout.timer e-tailor-backup.timer
```

| Unit | Cadence | What it does |
|---|---|---|
| `e-tailor.service` | always | the app on 127.0.0.1:3000, `Restart=always` |
| `e-tailor-sweep-orders.timer` | `*:0/15` | auto-release, SLA expiry, due-soon reminders, performance ladder |
| `e-tailor-sweep-payout.timer` | `*:0/15` | weekly payouts, retries, stuck-reservation recovery |
| `e-tailor-backup.timer` | daily 02:30 | DB snapshot + uploads tar + manifest + retention |

Logs: `journalctl -u e-tailor -f` (app), `journalctl -u e-tailor-sweep-orders.service`
(sweep outcomes — each run reports what it did). The timers hit the same
CRON_SECRET-guarded HTTP endpoints as `bun scripts/run-sweeps.ts`; the app must
be running for them to succeed (they `Wants=e-tailor.service` and retry next
tick on failure — `Persistent=true` also catches up after downtime).

## 4. Paystack

- **Charges** (escrow funding): webhook `charge.success`/`charge.failed` →
  `/api/webhooks/paystack`. Signed HMAC-SHA512 with the secret key;
  idempotent by payment reference; amount-checked.
- **Transfers** (tailor payouts): `transfer.success`/`failed`/`reversed` →
  `/api/webhooks/payouts`. Same safety ladder, keyed on the transfer reference.
- Rotating `PAYSTACK_SECRET_KEY` simultaneously rotates webhook signatures —
  Paystack signs with the current key, so rotation is atomic. No action needed
  beyond the `.env` change + restart.
- Optional IP pinning: see the commented block in `deploy/Caddyfile`; fetch
  the current list from <https://paystack.com/docs/payments/webhooks/>.

## 5. Backups + restore

**What the nightly backup is** (`scripts/backup.ts`, D-099):
`VACUUM INTO` online snapshot (consistent copy while writes continue),
tar of uploads, JSON manifest with SHA-256s + counters + the ledger-balance
invariant. Retention: newest overall, newest per day for 7 days, newest per
ISO week for 4 weeks. All state on `/data` → back the volume up off-host too
(the app can't save you from a lost disk).

**Restore drill** (do this monthly, and once at go-live):
```
deploy/restore.sh /data/backups/etailor-<stamp>.db /data/backups/etailor-<stamp>.uploads.tar.gz
```
Verifies the artifact (integrity + FK + ledger), boots it on :3001, requires
`/api/health` = 200, cleans up. Zero impact on the running server.

**Real restore** (incident):
1. `sudo systemctl stop e-tailor e-tailor-sweep-*.timer e-tailor-backup.timer`
2. `bun scripts/verify-backup.ts /data/backups/etailor-<stamp>.db` — must pass
3. `cp /data/backups/etailor-<stamp>.db /data/custom.db` (move the broken file
   aside first — never delete evidence)
4. `tar xzf /data/backups/etailor-<stamp>.uploads.tar.gz -C /data/uploads`
5. `sudo systemctl start e-tailor` → `curl 127.0.0.1:3000/api/health` → 200
6. Re-enable timers; check the admin ledger console balances.

**Litestream** (continuous replication, optional): if RPO of 24h is too coarse,
run Litestream against `/data/custom.db` (WAL streaming to S3-compatible
storage). The nightly VACUUM INTO snapshots remain valuable as
point-in-time archives either way.

## 6. Monitoring

- **Sentry (runtime errors)**: put `SENTRY_DSN` in `.env`, restart. Nothing
  else — no build step, no client bundle (D-098). Empty DSN = zero footprint.
  Unhandled errors + request-scoped failures land in Sentry with route context.
- **Uptime**: external monitor (UptimeRobot, Better Stack, …) polling
  `https://your-domain/api/health` every 1–5 min, alerting on non-200.
  The endpoint checks: DB reachable, **ledger balances**, uploads writable —
  it is a money-integrity tripwire, not just a ping.
- **Logs**: `journalctl -u e-tailor -f`. Sweeps and webhooks log their
  outcomes; `[webhook]` warnings (bad signature, amount mismatch, duplicate
  deposit) deserve eyes — they are money-adjacent events.

## 7. Secrets rotation (blast radius)

| Secret | Rotation effect |
|---|---|
| `NEXTAUTH_SECRET` | all sessions invalid — everyone signs in again. Do it in a maintenance window. |
| `OTP_PEPPER` | outstanding OTP codes become unverifiable (60s window) — effectively invisible. |
| `CRON_SECRET` | timers fail 401 until `.env` + restart; the app itself is unaffected. |
| `DELIVERY_CODE_SECRET` | in-flight hand-over codes invalid — tailors re-open the delivery panel to see fresh ones. |
| `PAYSTACK_SECRET_KEY` | webhooks re-sign atomically (provider-side); hosted checkout sessions change. |
| `SENTRY_DSN` | monitoring stops/starts. No app impact. |

## 8. Incident playbook

**Site down (health ≠ 200 / no response)**
1. `systemctl status e-tailor` — crashed? `journalctl -u e-tailor -n 100`.
2. Disk: `df -h /data` — a full volume fails writes (health uploads check) and
   can wedge SQLite. Clear space; backups retention helps.
3. DB: health `db` check failing → check `.env` DATABASE_URL, volume mount,
   file permissions (`etailor` user owns `/data`).
4. Last resort: restore the latest good backup (§5). The ledger-balance
   invariant in every backup manifest tells you which ones are trustworthy.

**Webhooks not arriving (orders stuck PAID-pending)**
1. Paystack dashboard → Settings → Webhooks: URL correct, both endpoints?
2. `journalctl -u e-tailor | grep webhook` — signature rejections mean a
   key mismatch (rotated key without restart?).
3. Paystack retries failed deliveries; the conditional-update idempotency in
   the webhook handlers makes replays safe — no double-posting risk.

**"database is locked" errors**
- WAL + busy_timeout 5000ms (verified per connection, D-100) make this rare at
  launch scale. If it appears: something long-running is holding a write
  transaction — check for a stuck sweep (`journalctl -u e-tailor-sweep-*`)
  or an accidental manual script; restart the app to release.

**Payout failures**
- `/admin/payouts` → FAILED tab shows reasons; Retry re-drives with the same
  transfer reference (idempotent at Paystack). Terminally failed payouts page
  the admin console — resolve the bank issue, then Retry.

## 9. Upgrades

```
cd /opt/e-tailor && sudo -u etailor git fetch && git checkout <tag>
sudo -u etailor bun install
sudo -u etailor bun prisma db push --accept-data-loss   # schema is push-based (D-102)
sudo -u etailor bun run build
sudo systemctl restart e-tailor
curl 127.0.0.1:3000/api/health   # must be 200
```

Rollback = `git checkout <previous-tag> && bun install && bun run build && restart`
(schema pushes are additive in practice; if a schema rollback is ever needed,
restore the pre-upgrade backup taken as a matter of procedure before every
upgrade: `sudo -u etailor bun scripts/backup.ts`).

**Procedure note**: take a manual backup BEFORE every upgrade, and run the
restore drill after any OS/SQLite/bun version change.

## 10. SQLite production notes (D-100/D-102)

- WAL journal (flipped at every boot — `src/lib/db.ts`), `busy_timeout=5000`
  and `foreign_keys=ON` verified on every pooled connection (Prisma engine
  defaults; empirically checked by `scripts/verify-sqlite-pragmas.ts`).
- `synchronous=FULL` kept — durability over milliseconds at launch scale.
  If write latency ever matters: `PRAGMA synchronous=NORMAL` under WAL is
  the standard trade (still crash-safe, last-checkpoint durability).
- Single process by design: the in-memory rate limiter, SSE fan-out and
  SQLite's single-writer all assume ONE app instance. Scale-out = Postgres
  graduation (below).
- Backups are online (`VACUUM INTO`) — never `cp` the file while the app
  runs; that copies a half-written database.

**Postgres graduation path** (when volume justifies it):
`DATABASE_URL` → Postgres, `prisma migrate deploy` (the schema is
Postgres-ready; launch used `db push` per D-102), swap the SQLite-backed
LIKE search for FTS/trigram (D-030 recorded the seam), move the rate limiter
to Redis (D-018 recorded the seam), and the SSE bus to Redis pub/sub (D-052
recorded the seam). Each seam was built as a one-file swap on purpose.

## 11. What is deliberately NOT here (recorded decisions)

- `withSentryConfig` build wrapper, client Sentry, tracing — D-098 (add later
  if needed; the runtime hook is already wired).
- `/help` + `/legal` pages — D-095 deferral; add before public marketing push.
- Migrations directory — D-102: `db push` for the SQLite launch;
  `prisma migrate` is the Postgres-path tool.
- Phase 2 features (job board, courier, fabric marketplace, subscriptions,
  video consultations, loyalty, i18n) — spec backlog.

## 12. Deploying on Render instead

The same app deploys on render.com: `render.yaml` at the repo root is a
Render Blueprint — one web service (bun on the native Node runtime) with
the same `/data` persistent-disk layout, plus the two sweep cron jobs as
CRON_SECRET-authenticated HTTP callers. The runbook for that path is
**`deploy/RENDER.md`**; it maps every section above to its Render
equivalent (disk snapshots for the backup timer, dashboard Environment
for `.env`, Render's edge for Caddy). Nothing in this file is needed on
Render — the systemd units and Caddyfile stay VM-only (D-105). The build
is database-free (D-105), since Render builds run without the disk.

## 13. Running the database on Supabase (D-106)

Everything above describes the SQLite-on-`/data` shape. The same app can
run its database on **Supabase PostgreSQL** instead — production's
default since D-106 — with the rest of this runbook unchanged. The full
runbook for that path is **`deploy/SUPABASE.md`** (project creation, the
connection-string selection table, seeding, backups). What changes on a
VM when the DB is Supabase:

- **`DATABASE_URL`** in the EnvironmentFile becomes the Supabase
  **session-pooler** URL (`postgresql://…?pgbouncer=true`) — never the
  transaction pooler (`:6543`) and never the IPv6-only direct URL.
- **Schema sync**: the preflight `prisma db push` is replaced by
  `bunx prisma migrate deploy --schema prisma/schema.postgres.prisma`
  (committed migrations only). The pg schema is *derived* from
  `prisma/schema.prisma` (`bun run pg:schema`, drift-guarded by
  `bun run pg:check`) — edit the SQLite schema, re-derive, cut a
  migration, deploy.
- **Client generation**: `bun run pg:generate` instead of
  `bun run db:generate` before building (`bun run build` /
  `bun run dev` / `bun install` auto-detect from `DATABASE_URL` since
  D-107).
- **Backups**: `scripts/backup.ts` switches to `pg_dump --format=custom`
  (honest SKIPPED if the binary is absent); the SQLite `VACUUM INTO`
  path stays for the SQLite shape. Supabase Pro adds daily snapshots
  server-side; the free tier has **no** DB backups (SUPABASE.md §7/§8).
- `/data` then holds only uploads + backup archives; the WAL-flip and
  the SQLite production notes in §10 simply don't apply.
