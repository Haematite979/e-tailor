#!/usr/bin/env bash
# Step 16 (D-090) — Lighthouse mobile audit over the five public
# pages, against the production build on :3100. All four categories
# (performance, accessibility, best-practices, SEO) — Section 16
# demands ≥90 on public pages and the a11y/SEO categories corroborate
# the axe scans and structural guards. Reports land in
# scripts/lighthouse/*.json; the score summary prints at the end.
set -euo pipefail
cd "$(dirname "$0")/.."

OUT=scripts/lighthouse
mkdir -p "$OUT"

export CHROME_PATH="$HOME/.cache/ms-playwright/chromium-1200/chrome-linux64/chrome"
CHROME_FLAGS="--headless --no-sandbox --disable-gpu --disable-dev-shm-usage"

declare -A PAGES=(
  [home]="/"
  [search]="/search"
  [category]="/categories/bridal"
  [storefront]="/tailors/amaka-stitches"
  [service]="/services/bespoke-ankara-midi-dress"
)

for name in "${!PAGES[@]}"; do
  echo "[lighthouse] $name ${PAGES[$name]}"
  bunx lighthouse "http://127.0.0.1:3100${PAGES[$name]}" \
    --chrome-flags="$CHROME_FLAGS" \
    --output=json \
    --output-path="$OUT/$name.json" \
    --quiet >/dev/null
done

echo "—— Lighthouse mobile scores (perf / a11y / best-practices / seo) ——"
for name in home search category storefront service; do
  bun -e "
const r = require('./$OUT/$name.json')
const cat = (k) => Math.round((r.categories[k]?.score ?? 0) * 100)
console.log(
  '$name'.padEnd(12),
  String(cat('performance')).padStart(3),
  String(cat('accessibility')).padStart(3),
  String(cat('best-practices')).padStart(3),
  String(cat('seo')).padStart(3),
)
"
done
