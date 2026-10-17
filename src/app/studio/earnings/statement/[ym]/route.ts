/**
 * GET /studio/earnings/statement/[ym] — CSV download of one statement
 * month (Step 13, spec 3.6/3.12). Tailor-scoped: the statement is built
 * through the session user's own profile; another studio's month is a
 * 404, not an empty file.
 */
import { NextResponse } from "next/server"

import { db } from "@/lib/db"
import { getCurrentUser } from "@/lib/rbac"
import {
  buildStatement,
  parseStatementMonth,
  statementCsv,
} from "@/lib/statement"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ ym: string }> },
) {
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  const { ym } = await params
  const month = parseStatementMonth(ym)
  if (!month) {
    return NextResponse.json({ error: "invalid month" }, { status: 404 })
  }

  const tailor = await db.tailorProfile.findUnique({
    where: { userId: user.id },
    select: { id: true, businessName: true },
  })
  if (!tailor) {
    return NextResponse.json({ error: "not found" }, { status: 404 })
  }

  const stmt = await buildStatement(db, tailor.id, month.year, month.month)
  const csv = statementCsv(stmt, tailor.businessName)
  const filename = `e-tailor-statement-${ym}.csv`

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  })
}
