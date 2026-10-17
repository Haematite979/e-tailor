"""Pixel-probe helper for the D-056 re-skin verification.

Checks a screenshot for the presence of the new signature palette values
and (optionally) samples a specific region. Usage:
  python3 scripts/probe-palette.py <png> [--region x y w h]
"""
import sys
from collections import Counter

from PIL import Image

SIGNATURES = {
    "green-1db954": (29, 185, 84),
    "green-1ed760": (30, 215, 96),
    "green-text-148a08": (20, 138, 8),
    "bg-f6f7f6": (246, 247, 246),
    "surface-white": (255, 255, 255),
    "surface2-ececec": (236, 236, 236),
    "text-121212": (18, 18, 18),
    "muted-6a6a6a": (106, 106, 106),
    "border-d8dcdc": (216, 220, 220),
    "dark-bg-121212": (18, 18, 18),
    "dark-surface-181818": (24, 24, 24),
    "dark-surface2-242424": (36, 36, 36),
    "dark-muted-b3b3b3": (179, 179, 179),
}


def close(a, b, tol=6):
    return all(abs(x - y) <= tol for x, y in zip(a, b))


def main():
    path = sys.argv[1]
    img = Image.open(path).convert("RGB")
    w, h = img.size
    print(f"{path}: {w}x{h}")

    if "--region" in sys.argv:
        i = sys.argv.index("--region")
        x, y, rw, rh = map(int, sys.argv[i + 1 : i + 5])
        img = img.crop((x, y, x + rw, y + rh))
        print(f"region: {x},{y} {rw}x{rh}")

    # Downsample for speed
    small = img.resize((min(500, img.width), min(500, img.height)))
    px = list(small.getdata())

    found = Counter()
    for p in px:
        for name, sig in SIGNATURES.items():
            if close(p, sig):
                found[name] += 1

    total = len(px)
    for name in SIGNATURES:
        n = found.get(name, 0)
        pct = 100 * n / total
        mark = "YES" if n > 0 else " - "
        print(f"  [{mark}] {name:22s} {n:6d} px ({pct:.2f}%)")

    # Old palette leftovers that must be GONE
    old = {
        "terracotta-8a3b2e": (138, 59, 46),
        "terracotta-light-d98370": (217, 131, 112),
        "cream-faf8f5": (250, 248, 245),
        "warm-border-e6e0d6": (230, 224, 214),
    }
    leftovers = Counter()
    for p in px:
        for name, sig in old.items():
            if close(p, sig, tol=4):
                leftovers[name] += 1
    for name, n in leftovers.items():
        print(f"  [OLD] {name}: {n} px {'<<< LEFTOVER!' if n > 20 else '(negligible)'}")


if __name__ == "__main__":
    main()
