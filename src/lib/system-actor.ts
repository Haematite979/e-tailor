/**
 * System service identity (Step 10's D-049 pattern, extracted for reuse).
 *
 * AuditLog.actorId is a FK to User — a fake id would silently drop audit
 * rows (caught during Step 10's design). Background machinery (sweeps,
 * webhooks) acts under this dedicated account instead of misattributing
 * actions to real users.
 */
import { db } from "@/lib/db"

const SYSTEM_EMAIL = "system@etailor.internal"

export async function getSystemActorId(): Promise<string> {
  const existing = await db.user.findUnique({
    where: { email: SYSTEM_EMAIL },
    select: { id: true },
  })
  if (existing) return existing.id
  const created = await db.user.create({
    data: { name: "System (scheduler)", email: SYSTEM_EMAIL, roles: [] },
  })
  return created.id
}
