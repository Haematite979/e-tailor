#!/usr/bin/env python3
"""Generate small test images (PNG) for Step 5 browser E2E verification."""
import os
import struct
import zlib

OUT = "/home/z/my-project/scripts/test-uploads"
os.makedirs(OUT, exist_ok=True)

def png(path, w, h, color, accent):
    rows = b""
    for y in range(h):
        row = b"\x00"
        for x in range(w):
            # diagonal accent stripes on a base color
            if (x + y) % 64 < 12:
                r, g, b = accent
            else:
                r, g, b = color
            row += bytes((r, g, b))
        rows += row

    def chunk(tag, data):
        c = tag + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(data)

# 7 portfolio photos (different colors), 1 ID doc, 1 selfie
colors = [
    ((120, 40, 90), (220, 180, 200)),   # magenta
    ((30, 90, 130), (150, 200, 230)),   # blue
    ((40, 120, 60), (170, 220, 180)),   # green
    ((140, 100, 30), (235, 210, 150)),  # gold
    ((90, 40, 130), (200, 170, 230)),   # purple
    ((130, 60, 40), (235, 190, 170)),   # rust
    ((40, 40, 110), (170, 170, 230)),   # indigo
]
for i, (base, accent) in enumerate(colors, 1):
    png(f"{OUT}/portfolio-{i}.png", 480, 480, base, accent)

png(f"{OUT}/id-doc.png", 640, 400, (40, 70, 100), (220, 235, 245))   # ID card-ish
png(f"{OUT}/selfie.png", 360, 360, (190, 160, 140), (240, 220, 200)) # selfie-ish

print("wrote", len(os.listdir(OUT)), "files to", OUT)
