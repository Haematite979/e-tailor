/**
 * Audit log helper (Step 5).
 *
 * Spec 3.12/13: every admin action is audit-logged, and KYC file views
 * are recorded. Failures must never break the user flow — an audit miss
 * is logged to stderr instead of throwing.
 */
import { Prisma } from "@prisma/client"

import { db } from "@/lib/db"

export async function logAudit(
  actorId: string,
  action: string,
  target: string,
  meta: Record<string, unknown>,
): Promise<void> {
  try {
    await db.auditLog.create({
      data: { actorId, action, target, meta: meta as Prisma.InputJsonValue },
    })
  } catch (err) {
    console.error(`[audit] failed to record ${action}`, err)
  }
}
