"""
Step 16 motion audit (D-095): gate every app-level hover effect behind
(hover: hover) and (pointer: fine) — the `hoverfine` custom variant.

- `hover:X`          -> `hoverfine:X`
- `group-hover:X`    -> `hoverfine:group-hover:X`
- `peer-hover:X`     -> `hoverfine:peer-hover:X`

Library inventory (src/components/ui/), the demo playground, and
already-gated utilities are untouched.
"""
import re
from pathlib import Path

ROOT = Path("/home/z/my-project/src")
EXCLUDE_PARTS = {"ui", "demo"}
PLACEHOLDER = "\x00GH\x00"

changed = []
for path in list((ROOT / "app").rglob("*.tsx")) + list((ROOT / "components").rglob("*.tsx")):
    if any(part in EXCLUDE_PARTS for part in path.parts):
        continue
    src = path.read_text()
    orig = src
    # Protect group-/peer- composites first (their inner "hover:" is not a
    # standalone variant).
    src = src.replace("group-hover:", PLACEHOLDER).replace("peer-hover:", "\x00PH\x00")
    # Gate every standalone hover: variant.
    src = re.sub(r"(?<![\w-])hover:", "hoverfine:", src)
    # Restore composites, wrapped in the media-query variant.
    src = src.replace(PLACEHOLDER, "hoverfine:group-hover:").replace("\x00PH\x00", "hoverfine:peer-hover:")
    if src != orig:
        path.write_text(src)
        changed.append(str(path.relative_to(ROOT)))

print(f"{len(changed)} files updated")
for f in changed:
    print(" ", f)
