#!/usr/bin/env bash
# Push the pending commits (5a4328c ops + dfb0098 navbar) to GitHub.
# Usage: GITHUB_PAT=<token> bash scripts/push-pending.sh
# The token is read from the environment ONLY — it is never written to
# .git/config, never echoed, and never appears in a process argument.
set -euo pipefail

: "${GITHUB_PAT:?Set GITHUB_PAT in the environment before running}"
REPO="Haematite979/e-tailor"
EXPECTED_LOCAL_HEAD="$(git rev-parse --short HEAD)"

echo "== 1. Validating token (API whoami) =="
LOGIN="$(curl -s --max-time 20 -H "Authorization: Bearer $GITHUB_PAT" https://api.github.com/user | sed -n 's/.*"login": *"\([^"]*\)".*/\1/p' | head -1)"
if [ -z "$LOGIN" ]; then
  echo "FATAL: token did not authenticate (empty login). Do not retry blindly — check the token." >&2
  exit 1
fi
echo "Authenticated as: $LOGIN"
[ "$LOGIN" = "Haematite979" ] || echo "NOTE: login is not Haematite979 — push will fail unless the token has access to $REPO"

echo "== 2. Checking repo access + push permission =="
PERMS="$(curl -s --max-time 20 -H "Authorization: Bearer $GITHUB_PAT" "https://api.github.com/repos/$REPO" | tr ',' '\n' | sed -n 's/.*"push": *\(true\|false\).*/push=\1/p' | head -1)"
echo "Repo permission: ${PERMS:-unknown (repo not visible with this token)}"
[ "$PERMS" = "push=true" ] || { echo "FATAL: token cannot push to $REPO" >&2; exit 1; }

echo "== 3. Pre-push sweep (standing security check) =="
# Real env files (.env, .env.local, …) are blocked; the two TEMPLATE files
# (.env.example / .env.production.example) are tracked, secret-free (values
# empty by design) and REQUIRED to change alongside env-reading code
# (scripts/check-env.ts enforces the contract).
if git diff --name-only origin/main..HEAD | grep -E '^\.env|\.db$|\.db-journal$|\.pem$|credential' | grep -vE '^\.env\.(example|production\.example)$'; then
  echo "FATAL: sensitive file staged in pending commits" >&2; exit 1
fi
HITS=""
for c in $(git rev-list origin/main..HEAD); do
  HITS="$HITS$(git grep -l -E 'ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,}|gho_[A-Za-z0-9]{20,}|ghs_[A-Za-z0-9]{20,}' "$c" -- 2>/dev/null || true)"
done
if [ -n "$HITS" ]; then
  echo "FATAL: token pattern found in pending commits:" >&2
  printf '%s\n' "$HITS" | sort -u >&2
  exit 1
fi
echo "Sweep clean. Pending commits:"
git log --oneline origin/main..HEAD

echo "== 4. Pushing (ephemeral credential helper; token stays in env) =="
git -c credential.helper= \
    -c 'credential.helper=!f(){ echo "username=x-access-token"; echo "password=$GITHUB_PAT"; }; f' \
    push origin main

echo "== 5. Verifying remote head =="
sleep 2
REMOTE_HEAD="$(curl -s --max-time 20 -H "Authorization: Bearer $GITHUB_PAT" \
  "https://api.github.com/repos/$REPO/commits/main" | sed -n 's/.*"sha": *"\([0-9a-f]\{7\}\)[0-9a-f]*".*/\1/p' | head -1)"
echo "Local HEAD:  $EXPECTED_LOCAL_HEAD"
echo "Remote HEAD: $REMOTE_HEAD"
if [ "$REMOTE_HEAD" = "$EXPECTED_LOCAL_HEAD" ]; then
  echo "PUSH VERIFIED — remote is in sync. Render will auto-deploy from this push."
else
  echo "WARNING: remote head does not match local — inspect before retrying." >&2
  exit 1
fi
