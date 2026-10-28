"""Check which hoverfine/group-hoverfine selectors are inside @media blocks."""
import glob
import re

css = open(sorted(glob.glob(".next-e2e/static/chunks/*.css"))[0]).read()

spans = []
pos = 0
while True:
    m = re.search(r"@media[^{]*\{", css[pos:])
    if not m:
        break
    start = pos + m.start()
    d = 0
    for j in range(start, len(css)):
        if css[j] == "{":
            d += 1
        elif css[j] == "}":
            d -= 1
            if d == 0:
                break
    spans.append((start, j, css[start : css.index("{", start)]))
    pos = j

gated, ungated = [], []
for cls in sorted(set(re.findall(r"(?:hoverfine|group-hoverfine)\\:[\w\\/.-]+", css))):
    p = css.find(cls)
    inside = any(s <= p <= e for s, e, _ in spans)
    (gated if inside else ungated).append(cls)

print(f"gated (inside @media):   {len(gated)}")
print(f"UNgated (outside @media): {len(ungated)}")
for c in ungated:
    print("  ", c)

print("\nmedia block types:")
for _, _, head in spans:
    if "hover" in head or "pointer" in head:
        print("  ", head.strip()[:60])
