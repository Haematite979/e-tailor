#!/usr/bin/env bash
# Step 16 (D-087) — serve the E2E production build on :3100 with the
# e2e database. Assumes scripts/e2e-prepare.sh has completed. The dev
# simulator (/dev/pay, /dev/payout) is live because no Paystack keys
# are configured — exactly the dev-payments gate the app itself checks.
set -euo pipefail
cd "$(dirname "$0")/.."

export PORT=3100
export HOSTNAME=127.0.0.1
export DATABASE_URL="file:/home/z/my-project/db/e2e.db"
export NEXTAUTH_URL="http://localhost:3100"
export NEXTAUTH_SECRET="e2e-test-secret-not-for-production-use"
export OTP_PEPPER="e2e-test-pepper"
export OTP_DEV_MODE=true

# A previous e2e server may still own :3100 (Next retitles the process
# to "next-server", so pattern-kills miss it) — a stale process would
# serve the previous build's in-memory HTML against the new build's
# chunks (ChunkLoadError). The port is e2e-dedicated: free it.
STALE_PID=$(ss -tlnp 2>/dev/null | grep ":3100 " | grep -oP 'pid=\K[0-9]+' | head -1 || true)
if [ -n "${STALE_PID:-}" ]; then
  echo "[e2e-server] freeing :3100 (pid $STALE_PID)" >&2
  kill "$STALE_PID" 2>/dev/null || true
  for _ in 1 2 3 4 5; do
    ss -tlnp 2>/dev/null | grep -q ":3100 " || break
    sleep 1
  done
fi

echo "[e2e-server] DATABASE_URL=$DATABASE_URL NEXTAUTH_URL=$NEXTAUTH_URL" >&2
exec node .next-e2e/standalone/server.js
