# The database on Supabase

The production database is **Supabase PostgreSQL** (D-106). We use exactly
one Supabase feature — a managed Postgres you don't have to babysit. No
Supabase Auth, no Supabase Storage, no Edge Functions, no client library:
the app is a self-contained Next.js server that talks plain Postgres via
Prisma, exactly as it talked SQLite in dev. That also means this runbook
applies almost verbatim to any other managed Postgres (Neon, RDS, a
self-hosted one) — only the dashboard steps change.

Why not the Render disk for the DB, as originally specced (D-001/D-105)?
Disks attach to exactly one service, take the DB down with every deploy's
stop-the-world restart, and pin you to the single-writer SQLite shape.
Supabase decouples the DB from the app's lifecycle: deploys don't touch
it, the free tier is real, and Pro adds managed daily backups — the
SQLite path stays available for the VM-first operator
(`deploy/OPERATIONS.md` §10/§13 documents both shapes).

| Concern | Where it lives now |
|---|---|
| Schema | `prisma/schema.postgres.prisma` — *derived* from `prisma/schema.prisma` (§3) |
| Migrations | `prisma/migrations/` (provider=postgresql), applied by Render's `preDeployCommand` |
| App client | generated at build time from the derived schema (D-107, `scripts/prebuild.mjs`) |
| Uploads / backup archives | still the Render `/data` disk (this file only moves the **database**) |
| Backups | Supabase-side snapshots + `scripts/backup.ts` `pg_dump` artifacts (§7) |

---

## 1. Create the project

1. **supabase.com → New project.** Pick the org, name it `e-tailor`
   (or `e-tailor-prod`), and set a **strong database password** — store
   it in your password manager now; Supabase can email it once but you
   shouldn't rely on that.
2. **Region: `eu-central-1` (Frankfurt)** — same metro as the Render
   web service (`frankfurt`, see `render.yaml`), so the app↔DB hop
   stays ~1–2 ms. Don't pick a US region out of habit; cross-ocean
   round-trips tax every query.
3. Plan: **Free** for staging, **Pro** for anything taking real orders
   (§8 has the decision table). You can upgrade in place later;
   nothing about the app changes.
4. Wait ~2 min for provisioning. Note the **project ref** — the
   20-ish-character slug in the dashboard URL
   (`https://supabase.com/dashboard/project/<ref>`). It appears in
   every connection string, so you'll be pasting it around.

The project starts with an empty `postgres` database — no tables. The
first deploy applies `prisma/migrations/0001_init` automatically (§3);
seeding is a separate, deliberate choice (§4).

## 2. The connection string

Dashboard → **Project Settings → Database → Connection string**. Supabase
offers three shapes; the selector matters more than it looks:

| String | Port / host shape | Verdict |
|---|---|---|
| **Session pooler** | `…pooler.supabase.com:5432/postgres?pgbouncer=true`, user `postgres.<ref>` | ✅ **Use this one.** Paste it as `DATABASE_URL` everywhere. |
| Transaction pooler | `…pooler.supabase.com:6543/postgres?pgbouncer=true` | ❌ Breaks Prisma prepared statements; `prisma migrate` hangs on advisory locks through it. Never for this app. |
| Direct connection | `db.<ref>.supabase.co:5432/postgres` | ❌ IPv6-only on current plans — Render's instances are IPv4, so it just doesn't connect. Also unpool ed. |

The exact string you want:

```
postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?pgbouncer=true
```

Keep the `?pgbouncer=true` parameter — it tells the Prisma engine it is
behind a pooler and to behave accordingly. The password will be
URL-encoded by the dashboard's copy button; if you ever assemble the
string by hand, encode special characters yourself (`@` → `%40` etc.).

Where it goes:

- **Render (Blueprint)** — the `DATABASE_URL` prompt at first sync
  (`sync: false`), then the service's Environment tab afterwards.
- **VM path** — the `DATABASE_URL` line in the EnvironmentFile
  (`deploy/OPERATIONS.md` §13).
- **Your laptop** — `.env` (comment out the SQLite line) for
  point-the-app-at-prod debugging, `pg_dump`/`pg_restore` runs, or
  `bun prisma/seed.ts` (§4).
- **`scripts/backup.ts`** — reads the same `DATABASE_URL`; the session
  pooler URL works fine for `pg_dump` too (§7).

## 3. Schema & migrations

One source of truth, two dialects:

- `prisma/schema.prisma` — **the** schema (SQLite, dev default).
- `prisma/schema.postgres.prisma` — a pure provider swap of the above,
  produced by `bun run pg:schema` (`scripts/gen-pg-schema.mjs`), never
  hand-edited. Enums go native, `Json` maps to `jsonb`; no type changes
  were needed when this was introduced (verified during D-106).
- `bun run pg:check` fails loudly if the derived file isn't exactly what
  the source would produce — run it after touching either file.

Migrations live in `prisma/migrations/` (`migration_lock.toml` says
`provider = "postgresql"`) and are applied with the schema flag:

```bash
bunx prisma migrate deploy --schema prisma/schema.postgres.prisma
```

Render runs exactly that in `preDeployCommand` on every deploy —
committed migrations only, idempotent. On the VM path it replaces the
old preflight `prisma db push` (OPERATIONS.md §13).

**Cutting a new migration** (the D-106 workflow):

1. Edit `prisma/schema.prisma` (never the derived file).
2. `bun run pg:schema` → re-derive.
3. `bun run pg:local` (§5) and, in another terminal:
   ```bash
   DATABASE_URL=postgresql://postgres:postgres@localhost:5433/etailor \
     bunx prisma migrate dev --schema prisma/schema.postgres.prisma --name <what_changed>
   ```
   `migrate dev` diffs the derived schema against the migration history
   and writes the SQL — do this against the local embedded Postgres,
   **not** against production Supabase.
4. Commit `schema.prisma` + `schema.postgres.prisma` + the new
   `prisma/migrations/<ts>_<name>/` directory together, and run
   `bun run pg:check` in CI-fashion before pushing.
5. Deploy; `preDeployCommand` applies it.

Schema rollbacks don't exist in practice — additive changes only; if a
change must be undone, restore the pre-upgrade backup artifact (§7),
same discipline as the VM runbook.

## 4. Seeding

`prisma/seed.ts` is dialect-neutral — point `DATABASE_URL` at Postgres
and run it:

- **Render Shell** (service → Shell tab; env is already set):
  `bun prisma/seed.ts`
- **From your laptop**: `DATABASE_URL='<session-pooler URL>' bun prisma/seed.ts`

What you get: the demo catalogue (8 categories, 7 listings, 3 ACTIVE
tailors) and the three demo accounts — `0800000001` admin,
`0800000002` Amaka (tailor), `08012345678` Ngozi (customer). ⚠️ The seed
rotates user ids, invalidating every existing sign-in session — run it
once, on an empty DB, not on a system with real users.

For a **real launch** you have two options, per `deploy/RENDER.md` §2:
seed and then delete the demo users/listings you don't want, or write a
trimmed seed (the categories table at minimum, so the browse surface
isn't empty). Then onboard tailors through `/studio/onboarding` and
verify them in `/admin/kyc`.

## 5. Testing the Postgres path locally

You don't need a Supabase project to exercise the production dialect —
`bun run pg:local` boots a real embedded Postgres (same binaries class
Supabase runs) in `.pglocal/`:

```bash
bun run pg:local          # boot + create db + migrate deploy, then wait (Ctrl+C stops)
bun run pg:local:stop     # stop from any terminal; data survives in .pglocal/
```

It prints the URL to paste into `.env`:

```
DATABASE_URL=postgresql://postgres:postgres@localhost:5433/etailor
```

Then `bun run dev` (or `build` + start) runs the whole app on Postgres
— the client auto-generates for the right dialect (D-107). What this
catches that SQLite dev doesn't: native enums, `jsonb`, the
`ci()` case-insensitivity shim (Postgres `LIKE` is case-sensitive;
SQLite's isn't — `src/lib/db.ts` papers over it), and the
`migrate deploy` flow itself. Port 5433 so a native local Postgres is
never disturbed; `.pglocal/` is gitignored; delete it for a clean
slate.

`bun scripts/verify-pg.ts` (run with the Postgres `DATABASE_URL`) is
the one-shot proof: row counters, the ledger-balance invariant, and a
cross-case `contains` query.

## 6. Querying the database

- **Supabase Studio** (dashboard → Table Editor / SQL Editor) is the
  day-to-day window. The Table Editor is fine for browsing; the SQL
  Editor is better for anything else.
- **psql** from your laptop with the session-pooler URL works normally
  if you want a real client.

Useful admin queries (SQL Editor):

```sql
-- The money tripwire /api/health checks, by hand:
SELECT (SUM(debit_minor) = SUM(credit_minor)) AS ledger_balanced
FROM "LedgerEntry";

-- Order pipeline at a glance:
SELECT status, COUNT(*) FROM "Order" GROUP BY status ORDER BY 2 DESC;

-- Payout queue:
SELECT status, COUNT(*), SUM(amount_minor) FROM "Payout" GROUP BY status;
```

⚠️ The ledger is **append-only by design** — never `UPDATE` or `DELETE`
`LedgerEntry` rows, even via Studio; corrections are reversing entries
(the suites assert this invariant, and `/api/health` fails on imbalance).
Read freely; write only through the app.

## 7. Backups & restore

Three layers, different jobs:

1. **Supabase-managed (Pro)** — daily snapshots retained **7 days**,
   restore from the dashboard. Supabase restores a backup **into a new
   project** (it never overwrites the live one): you get a fresh
   project with the data, repoint `DATABASE_URL` at it when ready.
   Free tier has **no** managed backups — that's the headline reason
   real-order systems go Pro (§8).
2. **Portable artifacts** — `bun scripts/backup.ts` with the Postgres
   `DATABASE_URL`: `pg_dump --format=custom` (compressed,
   `pg_restore`-able) + the uploads tar + the SHA-256 manifest with row
   counters and the ledger invariant, into `BACKUP_DIR`. On Render's
   node runtime `pg_dump` may be absent — the script records an honest
   `SKIPPED` for the DB half rather than pretending; run it from your
   laptop against the session-pooler URL for a true off-platform copy.
   Render disk snapshots cover `/data` (uploads), **not** the Supabase
   DB.
3. **Restore drill** — `pg_restore --list <dump>` to inspect, then
   restore into a scratch project:
   ```bash
   pg_restore --dbname '<scratch session-pooler URL>' --no-owner --no-privileges <dump>
   ```
   Verify with §6's ledger query before trusting it. Do this once, on
   a quiet evening, before you need it for real.

Before any long idle period on the **free** tier: take a `pg_dump`.
Paused projects keep their data; long-paused free projects are
eventually **deleted** (§8).

## 8. Free tier limits & pricing

| | Free | Pro |
|---|---|---|
| Price | $0 | $25/mo per project (incl. $10 compute credit) |
| Active projects | 2 | unlimited |
| Database size | 500 MB | 8 GB |
| Backups | **none** | daily, 7-day retention |
| Inactivity pause | **yes — 7 days** | no |
| Log retention | – | 7 days |

**The inactivity pause, specifically:** free projects pause after ~7
days without activity (an API/DB request resets the timer — one a day
suffices). A paused project comes back from the dashboard with data
intact, but everything 500s until you do. In practice this system
never trips it while deployed: Render's `healthCheckPath` hits
`/api/health` every few seconds, and each check pings the DB. The
pause only bites if the **app** is down for a week (or you delete the
Render service) — unpause from the dashboard, and expect the first
minutes to be slow.

**When to upgrade:** the moment real money moves, Pro's daily backups
alone justify it — a free-tier data loss with no snapshot is
unrecoverable. Combined costs with the app on Render
(`deploy/RENDER.md` §1): staging ≈ **$8/mo** (paid Render instance +
disk, Supabase free), production ≈ **$33/mo** (Supabase Pro).

What this file deliberately doesn't cover: Supabase Auth/Storage/Edge
Functions (unused — see the intro), read replicas, PITR ($100/mo
add-on — if you ever need it, you've outgrown this runbook), and
custom domains (the app never talks to Supabase by hostname a user
sees).
