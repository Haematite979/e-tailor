/**
 * Monthly earnings statements (Step 13, spec 3.6: "earnings statements
 * for tailors"). One query module shared by the earnings page and the
 * CSV download route so the numbers can never disagree.
 *
 * A statement month contains:
 * - EARNING lines: TAILOR_AVAILABLE credits attributed through
 *   order.tailorId (each is an escrow release; the order carries the
 *   fee snapshot and its number)
 * - PAYOUT lines: Payout rows created in the month (bank snapshot kept)
 */
import type { Prisma } from "@prisma/client"

import { db } from "@/lib/db"

export const STATEMENT_EPOCH = new Date("2026-01-01T00:00:00Z") // app launch

export type StatementEarningLine = {
  kind: "earning"
  at: Date
  netMinor: number
  feeMinor: number
  orderNumber: string
  currency: string
}

export type StatementPayoutLine = {
  kind: "payout"
  at: Date
  amountMinor: number
  reference: string | null
  status: string
  bank: string
  last4: string | null
}

export type StatementLine = StatementEarningLine | StatementPayoutLine

export type Statement = {
  year: number
  month: number // 1-12
  lines: StatementLine[]
  earnedNetMinor: number
  feesMinor: number
  paidOutMinor: number
}

/** Parse "YYYY-MM" → { year, month } or null when invalid/out of range. */
export function parseStatementMonth(
  raw: string | undefined,
  now = new Date(),
): { year: number; month: number } | null {
  if (!raw) return { year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 }
  const m = /^(\d{4})-(\d{2})$/.exec(raw)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  if (month < 1 || month > 12) return null
  const first = new Date(Date.UTC(year, month - 1, 1))
  const currentFirst = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  if (first < STATEMENT_EPOCH || first > currentFirst) return null
  return { year, month }
}

/** "YYYY-MM" for the month before/after — null at the epoch/current edge. */
export function prevStatementMonth(year: number, month: number): string | null {
  if (year === STATEMENT_EPOCH.getUTCFullYear() && month === 1) return null
  const d = new Date(Date.UTC(year, month - 2, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

export function nextStatementMonth(
  year: number,
  month: number,
  now = new Date(),
): string | null {
  const d = new Date(Date.UTC(year, month, 1))
  const currentFirst = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  if (d > currentFirst) return null
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

export function formatStatementMonth(year: number, month: number): string {
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-NG", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
}

type Tx = Prisma.TransactionClient | typeof db

/** Build one tailor's statement month (earnings + payouts, chronological). */
export async function buildStatement(
  tx: Tx,
  tailorId: string,
  year: number,
  month: number,
): Promise<Statement> {
  const from = new Date(Date.UTC(year, month - 1, 1))
  const to = new Date(Date.UTC(year, month, 1))

  const [earnings, payouts] = await Promise.all([
    tx.ledgerEntry.findMany({
      where: {
        account: "TAILOR_AVAILABLE",
        creditMinor: { gt: 0 },
        order: { tailorId },
        createdAt: { gte: from, lt: to },
      },
      orderBy: { createdAt: "asc" },
      select: {
        createdAt: true,
        creditMinor: true,
        order: {
          select: { number: true, platformFeeMinor: true, currency: true },
        },
      },
    }),
    tx.payout.findMany({
      where: { tailorId, createdAt: { gte: from, lt: to } },
      orderBy: { createdAt: "asc" },
      select: {
        createdAt: true,
        amountMinor: true,
        providerRef: true,
        status: true,
        bankCode: true,
        accountNumberLast4: true,
      },
    }),
  ])

  // The `order: { tailorId }` relation filter guarantees the relation is
  // present; the flatMap keeps the compiler honest without lying with `!`.
  const lines: StatementLine[] = [
    ...earnings.flatMap<StatementEarningLine>((e) =>
      e.order
        ? [{
            kind: "earning" as const,
            at: e.createdAt,
            netMinor: e.creditMinor,
            feeMinor: e.order.platformFeeMinor,
            orderNumber: e.order.number,
            currency: e.order.currency,
          }]
        : [],
    ),
    ...payouts.map<StatementPayoutLine>((p) => ({
      kind: "payout",
      at: p.createdAt,
      amountMinor: p.amountMinor,
      reference: p.providerRef,
      status: p.status,
      bank: p.bankCode ?? "",
      last4: p.accountNumberLast4,
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime())

  const earnedNetMinor = earnings.reduce((sum, e) => sum + e.creditMinor, 0)
  const feesMinor = earnings.reduce((sum, e) => sum + (e.order?.platformFeeMinor ?? 0), 0)
  const paidOutMinor = payouts.reduce((sum, p) => sum + p.amountMinor, 0)

  return { year, month, lines, earnedNetMinor, feesMinor, paidOutMinor }
}

/** Naira with 2 decimals for CSV cells ("38200.00"). */
export function csvMoney(minor: number): string {
  return (minor / 100).toFixed(2)
}

/** RFC-4180 CSV cell escaping. */
export function csvCell(value: string | number | null): string {
  const s = value === null ? "" : String(value)
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`
  return s
}

/** CSV export of one statement month (spec 3.12's export habit, tailor-side). */
export function statementCsv(stmt: Statement, businessName: string): string {
  const rows: (string | number | null)[][] = [
    ["E-Tailor earnings statement"],
    [businessName],
    [formatStatementMonth(stmt.year, stmt.month)],
    [],
    ["Date", "Type", "Reference", "Description", "Fee (NGN)", "Net earnings (NGN)", "Paid out (NGN)"],
  ]
  for (const line of stmt.lines) {
    if (line.kind === "earning") {
      rows.push([
        line.at.toISOString().slice(0, 10),
        "Earning",
        line.orderNumber,
        `Escrow released — ${line.orderNumber}`,
        csvMoney(line.feeMinor),
        csvMoney(line.netMinor),
        "",
      ])
    } else {
      rows.push([
        line.at.toISOString().slice(0, 10),
        "Payout",
        line.reference ?? "",
        `Payout to ${line.bank} ····${line.last4 ?? "????"} (${line.status.toLowerCase()})`,
        "",
        "",
        csvMoney(line.amountMinor),
      ])
    }
  }
  rows.push([])
  rows.push(["", "Totals", "", "", csvMoney(stmt.feesMinor), csvMoney(stmt.earnedNetMinor), csvMoney(stmt.paidOutMinor)])
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n"
}
