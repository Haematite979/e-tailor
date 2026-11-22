// D-115 codemod: lucide-react → HugeIcons (@hugeicons/react + @hugeicons/core-free-icons).
// Mapping verified icon-by-icon against actual SVG geometry (scripts/dump-hugeicon-geometry.cjs).
// JSX transform: <XIcon ... /> → <HugeiconsIcon icon={Cancel01Icon} ... />
// All props survive verbatim — hugeicons strokes are currentColor and CSS size-* classes
// override the width/height attributes, so Tailwind styling keeps working.
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs"
import { join } from "node:path"

// lucide name (with or without Icon suffix) → HugeIcons name
const MAP = {
  Loader2Icon: "LoaderCircleIcon", // open 270° arc — the lucide loader-circle shape
  XIcon: "Cancel01Icon",
  CheckIcon: "Tick02Icon",
  CheckCircle2Icon: "CheckmarkCircle02Icon",
  CheckCheckIcon: "TickDouble02Icon",
  ShieldCheckIcon: "ShieldCheckIcon",
  ShieldIcon: "Shield01Icon",
  ShieldAlertIcon: "ShieldAlertIcon",
  ChevronRightIcon: "ChevronRightIcon",
  ChevronLeftIcon: "ChevronLeftIcon",
  ChevronDownIcon: "ChevronDownIcon",
  ChevronUpIcon: "ChevronUpIcon",
  ChevronRight: "ChevronRightIcon", // bare lucide exports (shadcn components)
  MoreHorizontal: "MoreHorizontalIcon",
  ArrowRight: "ArrowRight02Icon", // tail + head = lucide arrow
  ArrowLeft: "ArrowLeft02Icon",
  ArrowRightIcon: "ArrowRight02Icon",
  ArrowLeftIcon: "ArrowLeft02Icon",
  ArrowDownToLineIcon: "ArrowDownToLineIcon",
  ChevronsLeftRightIcon: "ChevronsLeftRightIcon",
  StarIcon: "StarIcon",
  MessageSquareIcon: "MessageSquareIcon",
  MessageSquareQuoteIcon: "MessageSquareQuoteIcon",
  SearchIcon: "Search01Icon",
  SearchXIcon: "SearchXIcon",
  ScissorsIcon: "ScissorsIcon",
  MapPinIcon: "Location01Icon", // teardrop + inner circle = lucide MapPin
  ImagePlusIcon: "ImageAdd01Icon",
  ImageIcon: "Image01Icon",
  ShoppingBagIcon: "ShoppingBag01Icon",
  PlusIcon: "Add01Icon",
  MinusIcon: "MinusIcon",
  NotebookPenIcon: "Notebook02Icon",
  ClockIcon: "Clock01Icon", // circle r10 + hands
  CircleIcon: "CircleIcon",
  UserIcon: "UserIcon",
  StoreIcon: "Store01Icon",
  SendIcon: "Sent02Icon", // paper plane
  RulerIcon: "RulerIcon",
  PencilIcon: "PencilEdit01Icon",
  PenLineIcon: "Edit02Icon", // pencil + underline line
  InfoIcon: "InformationCircleIcon",
  HeartIcon: "HeartIcon",
  Undo2Icon: "Undo03Icon", // ccw curved arrow + head
  ScaleIcon: "BalanceScaleIcon", // justice scales (disputes)
  PhoneIcon: "Call02Icon", // classic handset
  PartyPopperIcon: "PartyPopperIcon",
  LogOutIcon: "LogOutIcon",
  InboxIcon: "InboxIcon",
  FlaskConicalIcon: "FlaskConicalIcon",
  FileTextIcon: "File01Icon", // doc + text lines
  CircleAlertIcon: "AlertCircleIcon", // circle + !
  AlertCircleIcon: "AlertCircleIcon",
  AlertTriangleIcon: "Alert01Icon", // triangle + !
  XCircleIcon: "CancelCircleIcon",
  BanknoteIcon: "BanknoteIcon",
  BadgeCheckIcon: "BadgeCheckIcon",
  Trash2Icon: "TrashIcon",
  TimerIcon: "StopWatchIcon", // circle + crown + hand
  TagIcon: "Tag01Icon",
  SunIcon: "Sun03Icon", // circle + 8 straight rays
  MoonIcon: "Moon02Icon", // crescent
  SparklesIcon: "SparklesIcon",
  SlidersHorizontalIcon: "SlidersHorizontalIcon",
  RefreshCwIcon: "Refresh03Icon", // arc + two arrowheads
  PrinterIcon: "PrinterIcon",
  PlayIcon: "PlayIcon",
  PanelLeftIcon: "PanelLeftIcon",
  PackageCheckIcon: "PackageCheckIcon",
  MailIcon: "Mail01Icon",
  HistoryIcon: "HistoryIcon", // clock + ccw arrow
  GripVerticalIcon: "GripVerticalIcon",
  FileCheckIcon: "FileCheckIcon",
  EyeIcon: "EyeIcon",
  ExternalLinkIcon: "ExternalLinkIcon",
  CrosshairIcon: "CrosshairIcon",
  CreditCardIcon: "CreditCardIcon",
  CoinsIcon: "Coins01Icon",
  CalendarIcon: "Calendar02Icon",
  BellIcon: "BellIcon",
  // second wave (multiline imports the single-line survey missed) — geometry-verified
  CalendarClockIcon: "CalendarClockIcon",
  HandCoinsIcon: "HandCoinsIcon",
  LockIcon: "LockKeyholeIcon", // classic padlock; hugeicons LockIcon is a circular design
  TruckIcon: "TruckIcon",
  PiggyBankIcon: "PiggyBankIcon",
  CalendarDaysIcon: "CalendarDaysIcon",
  DownloadIcon: "Download04Icon", // arrow + tray line = lucide Download
  LandmarkIcon: "LandmarkIcon",
  TrophyIcon: "TrophyIcon",
  CameraIcon: "Camera01Icon",
  PackageIcon: "PackageIcon",
  MessageCircleWarningIcon: "MessageCircleWarningIcon",
  MoreHorizontalIcon: "MoreHorizontalIcon",
}

const IMPORT_RE = /import\s*\{([^}]*)\}\s*from\s*["']lucide-react["']\s*;?\n?/g

function walk(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e)
    if (statSync(p).isDirectory()) acc = walk(p, acc)
    else if (/\.(tsx?|mts)$/.test(e)) acc.push(p)
  }
  return acc
}

let filesChanged = 0
let totalReplacements = 0
const missing = new Set()

for (const file of walk("src")) {
  const src = readFileSync(file, "utf8")
  if (!src.includes("lucide-react")) continue

  const imported = [] // lucide names in this file
  let body = src.replace(IMPORT_RE, (_m, names) => {
    for (const raw of names.split(",")) {
      const n = raw.trim()
      if (n) imported.push(n)
    }
    return "" // removed; rebuilt below
  })

  // verify mapping exists for every imported name
  for (const n of imported) if (!MAP[n]) missing.add(n)

  // JSX replacement: <Name followed by word boundary
  let count = 0
  for (const name of [...imported].sort((a, b) => b.length - a.length)) {
    const re = new RegExp(`<${name}\\b`, "g")
    body = body.replace(re, () => {
      count++
      return `<HugeiconsIcon icon={${MAP[name]}}`
    })
  }
  // no closing-tag forms (verified by grep), but be safe:
  for (const name of imported) {
    body = body.replace(new RegExp(`</${name}>`, "g"), "</HugeiconsIcon>")
  }

  // build the new imports
  const hugeNames = [...new Set(imported.map((n) => MAP[n]))].sort()
  const iconImport =
    hugeNames.length > 0
      ? hugeNames.join(", ").length > 90
        ? `import {\n  ${hugeNames.join(",\n  ")},\n} from "@hugeicons/core-free-icons"\n`
        : `import { ${hugeNames.join(", ")} } from "@hugeicons/core-free-icons"\n`
      : ""
  const reactImport = count > 0 ? `import { HugeiconsIcon } from "@hugeicons/react"\n` : ""

  // splice imports at the position of the first removed lucide import.
  // Simpler: insert after the last existing top-of-file import line.
  const lines = body.split("\n")
  let lastImport = -1
  for (let i = 0; i < Math.min(lines.length, 60); i++) {
    if (/^import [\s\S]/.test(lines[i]) || /^import\s/.test(lines[i])) lastImport = i
    // multi-line imports: closing "} from ..." lines also count
    if (/^} from ["]/.test(lines[i])) lastImport = i
  }
  const block = `${reactImport}${iconImport}`.trimEnd()
  if (block) lines.splice(lastImport + 1, 0, block)
  body = lines.join("\n")

  // tidy: collapse triple+ blank lines left by removed imports
  body = body.replace(/\n{3,}/g, "\n\n")

  writeFileSync(file, body)
  filesChanged++
  totalReplacements += count
  if (count !== imported.length) {
    console.log(`  NOTE ${file}: ${imported.length} imported, ${count} JSX uses (import-only ok?)`)
  }
}

console.log(`\nfiles changed: ${filesChanged}, JSX replacements: ${totalReplacements}`)
if (missing.size) {
  console.error("UNMAPPED NAMES:\n" + [...missing].join("\n"))
  process.exit(1)
}
