#!/usr/bin/env bash
# Step 16 (D-087) — prepare the E2E world:
#   1. fresh db/e2e.db seeded with the full demo dataset
#   2. production build into .next-e2e (dev server's .next untouched)
#   3. standalone server assets staged
# The demo dev database on :3000 is never touched.
set -euo pipefail
cd "$(dirname "$0")/.."

export DATABASE_URL="file:/home/z/my-project/db/e2e.db"
export NEXTAUTH_URL="http://localhost:3100"
export NEXTAUTH_SECRET="e2e-test-secret-not-for-production-use"
export OTP_PEPPER="e2e-test-pepper"
export OTP_DEV_MODE=true
export E2E_BUILD=1

echo "[e2e-prepare] reseeding db/e2e.db …"
rm -f db/e2e.db
# Hermetic run: the ISR cache on disk survives server restarts — drop
# the whole dist dir so no stale render can leak between runs.
rm -rf .next-e2e
bunx prisma db push --skip-generate > /tmp/e2e-push.log 2>&1 || {
  echo "[e2e-prepare] db push failed — tail of log:" >&2
  tail -20 /tmp/e2e-push.log >&2
  exit 1
}
bun prisma/seed.ts > /tmp/e2e-seed.log 2>&1 || {
  echo "[e2e-prepare] seed failed — tail of log:" >&2
  tail -20 /tmp/e2e-seed.log >&2
  exit 1
}
tail -1 /tmp/e2e-seed.log

echo "[e2e-prepare] building production bundle into .next-e2e …"
bunx next build > /tmp/e2e-build.log 2>&1 || {
  echo "[e2e-prepare] build failed — tail of log:" >&2
  tail -40 /tmp/e2e-build.log >&2
  exit 1
}
grep -E "Compiled successfully|Generating static pages" /tmp/e2e-build.log | head -3
# Guard against a silently-incomplete build (worker reaped mid-build
# has been observed in this sandbox — exit code stays 0).
if [ ! -f .next-e2e/standalone/server.js ] || [ ! -d .next-e2e/static/chunks ]; then
  echo "[e2e-prepare] build output incomplete — standalone/server.js or static/chunks missing" >&2
  exit 1
fi

# Standalone layout: with a custom distDir, the standalone server
# resolves assets from <standalone>/<distDir>/static — stage static +
# public files in the shape it expects.
cp -r .next-e2e/static .next-e2e/standalone/.next-e2e/static
cp -r public .next-e2e/standalone/

echo "[e2e-prepare] ready — run scripts/e2e-server.sh to serve :3100"
