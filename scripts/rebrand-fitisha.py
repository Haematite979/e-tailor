#!/usr/bin/env python3
"""Rebrand sweep: E-Tailor -> Fitisha (user-facing surfaces only).

Deliberately NOT touched (live infrastructure / internal identifiers):
  - Supabase bucket names e-tailor-public / e-tailor-private (exist in Supabase)
  - system@etailor.internal (seeded DB actor, order-sweeps route)
  - @customers.etailor... Paystack customer id domain
  - etailor-pin CSS class (map picker), __etailorBus (SSE global)
"""
from pathlib import Path

ROOT = Path("/home/z/my-project")

# (file, old, new, expected_count)
EDITS = [
    # Wordmark
    ("src/components/logo.tsx", "E&#8209;Tailor", "Fitisha", 1),
    # Metadata
    ("src/app/layout.tsx", 'default: "E-Tailor — Trusted tailors, made to measure"', 'default: "Fitisha — Trusted tailors, made to measure"', 1),
    ("src/app/layout.tsx", 'template: "%s · E-Tailor"', 'template: "%s · Fitisha"', 1),
    ("src/app/layout.tsx", 'title: "E-Tailor — Trusted tailors, made to measure"', 'title: "Fitisha — Trusted tailors, made to measure"', 2),  # openGraph + twitter
    ("src/app/layout.tsx", 'siteName: "E-Tailor"', 'siteName: "Fitisha"', 1),
    ("src/app/layout.tsx", 'alt: "E-Tailor — trusted tailors, made to measure"', 'alt: "Fitisha — trusted tailors, made to measure"', 1),
    # Onboarding wizard copy
    ("src/components/onboarding/wizard.tsx", "E-Tailor deducts a platform commission", "Fitisha deducts a platform commission", 1),
    # Payout statement CSV (contract asserted in check-payouts.ts)
    ("src/lib/statement.ts", '["E-Tailor earnings statement"]', '["Fitisha earnings statement"]', 1),
    ("scripts/check-payouts.ts", 'csv.startsWith("E-Tailor earnings statement")', 'csv.startsWith("Fitisha earnings statement")', 1),
    # Payout reason
    ("src/lib/payout-flow.ts", 'reason: "E-Tailor earnings payout"', 'reason: "Fitisha earnings payout"', 1),
    # SMS (Termii sender id limit 11 chars — "Fitisha" is 7)
    ("src/lib/sms.ts", '?? "E-Tailor"', '?? "Fitisha"', 2),
    ("src/lib/sms.ts", "Your E-Tailor code is", "Your Fitisha code is", 1),
    # Email sender default
    ("src/lib/email.ts", '"E-Tailor <notifications@e-tailor.ng>"', '"Fitisha <notifications@fitisha.ng>"', 1),
    # Storefront + pages
    ("src/app/tailors/[slug]/page.tsx", "<span>New on E-Tailor</span>", "<span>New on Fitisha</span>", 1),
    ("src/app/signin/page.tsx", "Sign in to E-Tailor with your phone number.", "Sign in to Fitisha with your phone number.", 1),
    ("src/app/studio/onboarding/page.tsx", "Sell your craft on E-Tailor", "Sell your craft on Fitisha", 1),
    ("src/app/account/orders/[id]/page.tsx", "E-Tailor Nigeria — support@etailor.ng", "Fitisha Nigeria — support@fitisha.ng", 1),
    # Geocoding courtesy User-Agent
    ("src/app/api/geocode/route.ts", "E-Tailor-onboarding/1.0 (contact: dev@etailor.local)", "Fitisha-onboarding/1.0 (contact: dev@fitisha.local)", 1),
    # Download filenames users/admins see
    ("src/app/studio/earnings/statement/[ym]/route.ts", "e-tailor-statement-${ym}.csv", "fitisha-statement-${ym}.csv", 1),
    ("src/app/admin/export/[what]/route.ts", "e-tailor-ledger-", "fitisha-ledger-", 1),
    ("src/app/admin/export/[what]/route.ts", "e-tailor-payouts-", "fitisha-payouts-", 1),
    # Leakage guard banner copy + design-intent comment
    ("src/lib/leakage.ts", '"e-tailor",', '"fitisha",', 1),
    ("src/lib/leakage.ts", "keep chat and payment here on e-Tailor", "keep chat and payment here on Fitisha", 3),
    # OG image generator (regenerated afterwards)
    ("scripts/gen-seo-assets.mjs", ">E-Tailor</text>", ">Fitisha</text>", 1),
]

failures = []
for rel, old, new, expected in EDITS:
    path = ROOT / rel
    text = path.read_text(encoding="utf-8")
    count = text.count(old)
    if count != expected:
        failures.append(f"{rel}: expected {expected}x {old!r}, found {count}")
        continue
    path.write_text(text.replace(old, new), encoding="utf-8")
    print(f"  ok  {rel}: {old[:48]!r} x{count}")

if failures:
    print("\nFAILED:")
    for f in failures:
        print(" ", f)
    raise SystemExit(1)

leftover = []
for rel in sorted({e[0] for e in EDITS}):
    text = (ROOT / rel).read_text(encoding="utf-8")
    for token in ("E-Tailor", "e-Tailor", "etailor.ng", "e-tailor.ng"):
        if token in text:
            leftover.append(f"{rel}: still contains {token!r}")
print("\nLeftover user-facing brand strings:", leftover if leftover else "NONE")
raise SystemExit(1 if leftover else 0)
