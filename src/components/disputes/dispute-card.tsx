import { db } from "@/lib/db"
import { formatMoney } from "@/lib/format"
import { orderEscrowHeldMinor } from "@/lib/ledger"
import { signDisputeUrl } from "@/lib/storage"
import { resolutionLabel } from "@/lib/disputes"
import type { DisputeResolution } from "@/lib/types"
import { Card, CardContent } from "@/components/ui/card"
import { DisputeMessageForm } from "@/components/disputes/dispute-message-form"
import { HugeiconsIcon } from "@hugeicons/react"
import { BalanceScaleIcon, ShieldCheckIcon } from "@hugeicons/core-free-icons"

/**
 * Dispute thread card (Step 14, spec 3.9) — shared by the customer order
 * page, the studio order page and the admin console. The page proves
 * membership first (structural ownership / admin gate), then mints signed
 * evidence URLs here; the card itself is pure presentation.
 */

export type DisputeMessageDTO = {
  id: string
  authorName: string
  role: "CUSTOMER" | "TAILOR" | "ADMIN"
  body: string | null
  /** Signed, in-flight URLs — re-minted on every render (30 min TTL). */
  photos: string[]
  createdAt: string
}

export type DisputeDTO = {
  id: string
  status: "OPEN" | "TAILOR_RESPONDED" | "UNDER_REVIEW" | "RESOLVED"
  reason: string
  evidence: string[]
  resolution: DisputeResolution | null
  refundMinor: number | null
  resolvedAt: string | null
  createdAt: string
  /** Escrow currently held for the order (ledger truth). */
  heldMinor: number
  currency: string
  messages: DisputeMessageDTO[]
}

/** Load + serialize a dispute for an order (null when none). Server-only. */
export async function loadDisputeForOrder(orderId: string): Promise<DisputeDTO | null> {
  const dispute = await db.dispute.findUnique({
    where: { orderId },
    select: {
      id: true,
      status: true,
      reason: true,
      evidence: true,
      resolution: true,
      refundMinor: true,
      resolvedAt: true,
      createdAt: true,
      messages: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          role: true,
          body: true,
          photos: true,
          createdAt: true,
          author: { select: { name: true } },
        },
      },
      order: { select: { currency: true } },
    },
  })
  if (!dispute) return null

  const heldMinor = await orderEscrowHeldMinor(orderId)
  const photos = (urls: unknown): string[] =>
    Array.isArray(urls) ? (urls as string[]).map((u) => signDisputeUrl(u)) : []

  return {
    id: dispute.id,
    status: dispute.status,
    reason: dispute.reason,
    evidence: photos(dispute.evidence),
    resolution: (dispute.resolution as DisputeResolution | null) ?? null,
    refundMinor: dispute.refundMinor,
    resolvedAt: dispute.resolvedAt ? dispute.resolvedAt.toISOString() : null,
    createdAt: dispute.createdAt.toISOString(),
    heldMinor,
    currency: dispute.order.currency,
    messages: dispute.messages.map((m) => ({
      id: m.id,
      authorName: m.author.name ?? "User",
      role: m.role as DisputeMessageDTO["role"],
      body: m.body,
      photos: photos(m.photos),
      createdAt: m.createdAt.toISOString(),
    })),
  }
}

const STATUS_STYLES: Record<DisputeDTO["status"], string> = {
  OPEN: "bg-warning/10 text-warning",
  TAILOR_RESPONDED: "bg-info/10 text-info",
  UNDER_REVIEW: "bg-info/10 text-info",
  RESOLVED: "bg-success/10 text-success",
}

const STATUS_LABELS: Record<DisputeDTO["status"], string> = {
  OPEN: "Open — waiting for the tailor's response",
  TAILOR_RESPONDED: "The tailor has responded",
  UNDER_REVIEW: "The platform is reviewing",
  RESOLVED: "Resolved",
}

const ROLE_STYLES: Record<DisputeMessageDTO["role"], string> = {
  CUSTOMER: "bg-surface-2 text-foreground",
  TAILOR: "bg-accent/10 text-accent-text",
  ADMIN: "bg-info/10 text-info",
}

const ROLE_LABELS: Record<DisputeMessageDTO["role"], string> = {
  CUSTOMER: "Customer",
  TAILOR: "Tailor",
  ADMIN: "Platform",
}

function rulingSummary(dispute: DisputeDTO): string {
  if (!dispute.resolution) return ""
  const base = resolutionLabel(dispute.resolution)
  if (dispute.resolution === "PARTIAL_REFUND" && dispute.refundMinor != null) {
    return base
  }
  if (dispute.resolution === "FULL_REFUND" && dispute.refundMinor != null) {
    return `full refund of ${formatMoney(dispute.refundMinor, dispute.currency)} to the customer`
  }
  return base
}

export function DisputeCard({
  dispute,
  viewerRole,
}: {
  dispute: DisputeDTO
  /** Who is looking — decides the message form's framing. */
  viewerRole: "CUSTOMER" | "TAILOR" | "ADMIN"
}) {
  const opened = new Intl.DateTimeFormat("en-NG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(dispute.createdAt))

  return (
    <Card className="border-warning/40">
      <CardContent className="flex flex-col gap-4 p-4 sm:p-6">
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 font-display text-h3">
              <HugeiconsIcon icon={BalanceScaleIcon} className="size-5 text-warning" aria-hidden="true" />
              Dispute
            </h2>
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLES[dispute.status]}`}
            >
              {STATUS_LABELS[dispute.status]}
            </span>
          </div>
          <p className="text-small text-muted-foreground">
            Opened {opened} · Escrow held:{" "}
            <span className="tnum font-medium text-foreground">
              {formatMoney(dispute.heldMinor, dispute.currency)}
            </span>
          </p>
        </div>

        {dispute.status === "RESOLVED" ? (
          <div
            role="status"
            className="flex items-start gap-3 rounded-md border border-success/40 bg-success/10 p-4"
          >
            <HugeiconsIcon icon={ShieldCheckIcon} className="mt-0.5 size-5 shrink-0 text-success" aria-hidden="true" />
            <div className="flex flex-col gap-0.5">
              <p className="font-medium capitalize text-foreground">
                Ruling: {rulingSummary(dispute)}
              </p>
              {dispute.resolvedAt ? (
                <p className="text-small text-muted-foreground">
                  {new Intl.DateTimeFormat("en-NG", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(dispute.resolvedAt))}
                </p>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="text-small text-muted-foreground">
            The money is frozen in escrow until the platform rules. Keep the
            conversation here — every word and photo is part of the record the
            ruling is made from.
          </p>
        )}

        {/* ── Evidence thread ─────────────────────────────────── */}
        <ol className="flex flex-col gap-3">
          {dispute.messages.map((m) => (
            <li
              key={m.id}
              className={`flex flex-col gap-1.5 rounded-md border p-3 ${
                m.role === "ADMIN" ? "border-info/40 bg-info/5" : "border-border"
              }`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="flex items-center gap-2 text-small font-medium text-foreground">
                  {m.authorName}
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${ROLE_STYLES[m.role]}`}
                  >
                    {ROLE_LABELS[m.role]}
                  </span>
                </p>
                <p className="tnum text-xs text-muted-foreground">
                  {new Intl.DateTimeFormat("en-NG", {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }).format(new Date(m.createdAt))}
                </p>
              </div>
              {m.body ? (
                <p className="whitespace-pre-line text-small text-foreground">{m.body}</p>
              ) : null}
              {m.photos.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {m.photos.map((url, i) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <img
                        src={url}
                        alt={`Evidence photo ${i + 1} from ${m.authorName}`}
                        className="size-20 rounded-md border border-border object-cover"
                        loading="lazy"
                      />
                    </a>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ol>

        {dispute.status !== "RESOLVED" ? (
          <DisputeMessageForm disputeId={dispute.id} viewerRole={viewerRole} />
        ) : (
          <p className="text-xs text-muted-foreground">
            This thread is closed. The ruling above is final — contact the
            platform if you believe something is factually wrong.
          </p>
        )}
      </CardContent>
    </Card>
  )
}
