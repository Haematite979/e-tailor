#!/usr/bin/env bash
#
# D-099 — backup restore drill. A backup you have never restored is a
# hope, not a backup.
#
#   deploy/restore.sh <backup.db> [uploads.tar.gz] [--verify-only]
#
# What the drill does:
#   1. copies the backup into a temp dir (the artifact is never touched)
#   2. bun scripts/verify-backup.ts — integrity_check, foreign_key_check,
#      counters, ledger-balance invariant
#   3. unless --verify-only: BOOTS the production standalone server on
#      :3001 against the restored file and requires /api/health = 200
#      (db + ledger + uploads all green against the restored state)
#   4. cleans everything up (server killed, temp dir removed)
#
# The REAL restore (documented in deploy/OPERATIONS.md "Backups") is the
# same steps 1–2 plus: stop the app, move the verified file over the
# live DATABASE_URL path, untar uploads over UPLOAD_DIR, start the app.
#
# Requires: a production build (.next/standalone) — `bun run build` —
# and .env beside the project root (boot smoke only).
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_ROOT"

if [[ $# -lt 1 ]]; then
  echo "usage: deploy/restore.sh <backup.db> [uploads.tar.gz] [--verify-only]" >&2
  exit 2
fi

BACKUP_DB="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
shift || true
VERIFY_ONLY=0
UPLOADS_TAR=""
for a in "$@"; do
  case "$a" in
    --verify-only) VERIFY_ONLY=1 ;;
    *) UPLOADS_TAR="$(cd "$(dirname "$a")" && pwd)/$(basename "$a")" ;;
  esac
done

[[ -f "$BACKUP_DB" ]] || { echo "restore: backup not found: $BACKUP_DB" >&2; exit 1; }
[[ -f ".next/standalone/server.js" ]] || {
  echo "restore: no production build (.next/standalone/server.js) — run: bun run build" >&2
  exit 1
}

TMP="$(mktemp -d /tmp/etailor-restore.XXXXXX)"
SERVER_PID=""
cleanup() {
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT

echo "── restore drill ─────────────────────────────────────────────"
echo "backup : $BACKUP_DB"
[[ -n "$UPLOADS_TAR" ]] && echo "uploads: $UPLOADS_TAR"
echo "temp   : $TMP"
echo

cp "$BACKUP_DB" "$TMP/restored.db"

if [[ -n "$UPLOADS_TAR" ]]; then
  mkdir -p "$TMP/uploads"
  tar xzf "$UPLOADS_TAR" -C "$TMP/uploads"
  echo "uploads extracted: $(find "$TMP/uploads" -type f | wc -l) file(s)"
  # top of the listing for eyeballs
  find "$TMP/uploads" -type f | head -5 | sed 's/^/  /'
fi

echo "── 1/2  verifying backup artifact ────────────────────────────"
bun scripts/verify-backup.ts "$TMP/restored.db"

if [[ "$VERIFY_ONLY" == "1" ]]; then
  echo
  echo "restore drill (--verify-only): PASSED"
  exit 0
fi

echo
echo "── 2/2  booting restored DB on :3001 ─────────────────────────"
# Explicit env beats bun --env-file; the standalone server itself does
# NOT auto-load .env (the Step 16 lesson) — hence --env-file here.
DATABASE_URL="file:$TMP/restored.db" \
UPLOAD_DIR="$TMP/uploads" \
PORT=3001 HOSTNAME=127.0.0.1 NODE_ENV=production \
  bun --env-file=.env .next/standalone/server.js >"$TMP/server.log" 2>&1 &
SERVER_PID=$!

HEALTH=""
for i in $(seq 1 60); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "restore: server exited during boot — log tail:" >&2
    tail -20 "$TMP/server.log" >&2
    exit 1
  fi
  CODE="$(curl -s -o "$TMP/health.json" -w '%{http_code}' http://127.0.0.1:3001/api/health || true)"
  if [[ "$CODE" == "200" ]]; then HEALTH="ok"; break; fi
  if [[ "$CODE" == "503" ]]; then
    echo "restore: health = 503 — restored state is NOT healthy:" >&2
    cat "$TMP/health.json" >&2
    exit 1
  fi
  sleep 1
done

if [[ -z "$HEALTH" ]]; then
  echo "restore: /api/health never answered 200 within 60s — log tail:" >&2
  tail -20 "$TMP/server.log" >&2
  exit 1
fi

echo "health : 200 OK"
echo "body   : $(cat "$TMP/health.json")"
echo
echo "restore drill: PASSED — backup restorable and healthy"
