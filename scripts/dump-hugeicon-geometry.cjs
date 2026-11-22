// Dump compact SVG geometry of HugeIcons candidates to compare against lucide shapes
const icons = {
  // spinner (lucide Loader2 = arc + 12 spokes)
  Loading01Icon: 1, Loading02Icon: 1, Loading03Icon: 1, LoaderIcon: 1, LoaderCircleIcon: 1,
  // X (two crossing lines)
  Cancel01Icon: 1, Cancel02Icon: 1,
  // check (single polyline)
  Tick01Icon: 1, Tick02Icon: 1, CheckIcon: 1,
  // check-circle (lucide CheckCircle2)
  CheckmarkCircle01Icon: 1, CheckmarkCircle02Icon: 1, CheckmarkCircle03Icon: 1,
  // double check
  TickDouble01Icon: 1, TickDouble02Icon: 1,
  // sun (circle + 8 rays), moon (crescent)
  Sun01Icon: 1, Sun02Icon: 1, Sun03Icon: 1, Moon01Icon: 1, Moon02Icon: 1,
  // clock (plain face)
  Clock01Icon: 1, Clock02Icon: 1, Clock03Icon: 1,
  // calendar
  Calendar01Icon: 1, Calendar02Icon: 1, Calendar03Icon: 1,
  // bell
  BellIcon: 1, Notification01Icon: 1, Notification03Icon: 1,
  // triangle alert (lucide AlertTriangle), circle alert (lucide CircleAlert / AlertCircle)
  Alert01Icon: 1, Alert02Icon: 1, AlertCircleIcon: 1, CancelCircleIcon: 1,
  // arrows: lucide ArrowRight has tail; 02 might be chevron-like
  ArrowRight01Icon: 1, ArrowRight02Icon: 1, ArrowLeft01Icon: 1, ArrowLeft02Icon: 1,
  ChevronRightIcon: 1, ChevronsLeftRightIcon: 1,
  // map pin (lucide MapPin = teardrop with inner circle)
  Location01Icon: 1, Location02Icon: 1, Location03Icon: 1,
  // phone (lucide Phone = classic handset)
  PhoneCallIcon: 1, Call02Icon: 1, Call03Icon: 1,
  // send (lucide Send = paper plane)
  Sent02Icon: 1, SentIcon: 1, FastMailIcon: 1,
  // pencil (lucide Pencil), pen-line (lucide PenLine = pen + underline)
  Edit01Icon: 1, Edit02Icon: 1, Edit03Icon: 1, PencilEdit01Icon: 1, PencilEdit02Icon: 1,
  // notebook-pen (lucide NotebookPen)
  Notebook01Icon: 1, Notebook02Icon: 1,
  // timer (lucide Timer = stopwatch w/ crown)
  Timer01Icon: 1, Timer02Icon: 1, StopWatchIcon: 1,
  // sliders (lucide SlidersHorizontal)
  SlidersHorizontalIcon: 1, FilterHorizontalIcon: 1, Settings02Icon: 1, Settings04Icon: 1,
  // refresh (lucide RefreshCw = two curved arrows)
  Refresh01Icon: 1, Refresh03Icon: 1, Refresh04Icon: 1, ArrowReloadHorizontalIcon: 1,
  // undo (lucide Undo2 = single curved ccw arrow)
  UndoIcon: 1, Undo02Icon: 1, Undo03Icon: 1,
  // party popper, scale (justice), more-horizontal (3 dots), grip (6 dots)
  PartyPopperIcon: 1, BalanceScaleIcon: 1, MoreHorizontalIcon: 1, More01Icon: 1, GripVerticalIcon: 1,
  // plus/minus signs
  Add01Icon: 1, PlusSignIcon: 1, MinusIcon: 1, MinusSignIcon: 1,
  // misc exact-name sanity
  ScissorsIcon: 1, StarIcon: 1, HeartIcon: 1, UserIcon: 1, EyeIcon: 1, PlayIcon: 1,
  CreditCardIcon: 1, BanknoteIcon: 1, Coins01Icon: 1, Tag01Icon: 1, Shield01Icon: 1,
  ShieldCheckIcon: 1, ShieldAlertIcon: 1, Search01Icon: 1, SearchXIcon: 1,
  CrosshairIcon: 1, ExternalLinkIcon: 1, PrinterIcon: 1, PanelLeftIcon: 1,
  PackageCheckIcon: 1, BadgeCheckIcon: 1, FlaskConicalIcon: 1, RulerIcon: 1,
  File01Icon: 1, FileCheckIcon: 1, Doc01Icon: 1, HistoryIcon: 1, InboxIcon: 1,
  Mail01Icon: 1, Store01Icon: 1, ShoppingBag01Icon: 1, Image01Icon: 1, ImageAdd01Icon: 1,
  CircleIcon: 1, MessageSquareIcon: 1, Message01Icon: 1, Message02Icon: 1,
  MessageSquareQuoteIcon: 1, InformationCircleIcon: 1, LogOutIcon: 1, LogInIcon: 1,
  SparklesIcon: 1, ArrowDownToLineIcon: 1, ArrowLeftRightIcon: 1, AlertCircleIcon: 1,
}

const base = "node_modules/@hugeicons/core-free-icons/dist/cjs/"
const fs = require("fs")
for (const name of Object.keys(icons)) {
  const p = base + name + ".js"
  if (!fs.existsSync(p)) { console.log(`?? ${name} — file missing`); continue }
  const src = fs.readFileSync(p, "utf8")
  const m = src.match(/const \w+ = (\[[\s\S]*?\]);/s)
  if (!m) { console.log(`?? ${name} — no array`); continue }
  const arr = eval(m[1])
  const parts = arr.map(([tag, a]) => {
    const d = a.d ? `d=${String(a.d).slice(0, 72)}` : `${tag}${Object.keys(a).filter(k => k !== "key").map(k => `${k}=${a[k]}`).join(",").slice(0, 40)}`
    return `<${tag} ${d}${String(a.d || "").length > 72 ? "…" : ""}>`
  })
  console.log(`${name}  [${arr.length} elems]\n    ${parts.join("\n    ")}`)
}
