#!/usr/bin/env bash
#
# D-103 — generate the secrets half of a production .env.
#
#   deploy/gen-env.sh > my-env            # print a filled skeleton
#   deploy/gen-env.sh /opt/e-tailor/.env  # write it (mode 600)
#
# Generates strong values for every app-owned secret. The operator still
# fills in: the domain, database/upload paths, and provider keys
# (Paystack, Termii, Resend) — those cannot be generated, only obtained.
set -euo pipefail

gen() { openssl rand -"$1" "$2" | tr -d '\n'; }

write_env() {
  cat <<EOF
# E-Tailor production environment — generated $(date -u +"%Y-%m-%dT%H:%M:%SZ")
# Secrets below were generated fresh; fill in every TODO before booting.
# Validate after editing: bun scripts/check-env.ts

# ── Database ──
DATABASE_URL=file:/data/custom.db        # TODO: absolute path on the persistent volume

# ── Auth ──
NEXTAUTH_URL=https://etailor.example.com # TODO: your real domain (matches Caddyfile)
NEXTAUTH_SECRET=$(gen base64 32)
OTP_PEPPER=$(gen base64 24)
OTP_DEV_MODE=false

# ── SMS (sign-in codes) ──
SMS_PROVIDER=termii
TERMII_API_KEY=                          # TODO: Termii dashboard
TERMII_SENDER_ID=                        # TODO: approved sender ID

# ── Payments ──
PAYSTACK_SECRET_KEY=                     # TODO: Paystack LIVE key (empty = dev simulator)
DEFAULT_COMMISSION_BPS=1000

# ── Order lifecycle + cron ──
AUTORELEASE_HOURS=72
ORDER_SLA_HOURS=24
CRON_SECRET=$(gen hex 32)
DELIVERY_CODE_SECRET=$(gen hex 32)

# ── Email ──
EMAIL_PROVIDER=resend
RESEND_API_KEY=                          # TODO: Resend dashboard
EMAIL_FROM=E-Tailor <notifications@your-domain.ng>  # TODO: verified sender

# ── Files + backups (persistent volume) ──
UPLOAD_DIR=/data/uploads
BACKUP_DIR=/data/backups

# ── Monitoring (optional) ──
SENTRY_DSN=
SENTRY_ENVIRONMENT=production
EOF
}

if [[ $# -eq 0 ]]; then
  write_env
elif [[ $# -eq 1 ]]; then
  out="$1"
  [[ -e "$out" ]] && { echo "gen-env: refusing to overwrite existing $out" >&2; exit 1; }
  umask 077
  write_env >"$out"
  chmod 600 "$out"
  echo "gen-env: wrote $out (mode 600) — now fill in every TODO"
else
  echo "usage: deploy/gen-env.sh [output-file]" >&2
  exit 2
fi
