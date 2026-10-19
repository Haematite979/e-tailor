#!/usr/bin/env bash
# Step 17 validation: Caddyfile syntax + systemd unit structural check.
C=/usr/bin/caddy
"$C" validate --adapter caddyfile --config /home/z/my-project/deploy/Caddyfile 2>&1 | tail -2
echo "--- systemd-analyze verify (expect binary-path warnings only — target-server paths) ---"
cd /home/z/my-project/deploy
systemd-analyze verify ./e-tailor.service ./e-tailor-sweep-orders.service ./e-tailor-sweep-orders.timer ./e-tailor-sweep-payout.service ./e-tailor-sweep-payout.timer ./e-tailor-backup.service ./e-tailor-backup.timer 2>&1 | head -20
echo "systemd-analyze exit: $?"
