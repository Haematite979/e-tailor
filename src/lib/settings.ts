/**
 * Editable platform settings (Step 15, D-081, spec 3.12 "Fee and
 * commission rules").
 *
 * A tiny key–value store (PlatformSetting) instead of a typed column per
 * knob: the read happens INSIDE the caller's transaction so the value the
 * admin preview shows and the value the release path charges can never
 * disagree, and new knobs are additive rows, not migrations. Values are
 * validated both on write (the action) and on read (defensive — a
 * hand-edited row degrades to the fallback, never to a bad fee).
 *
 * Precedence for the commission default: tailor override > setting row >
 * DEFAULT_COMMISSION_BPS env > hard default (payments.ts).
 */
import type { Prisma } from "@prisma/client"

import { db } from "@/lib/db"

type Tx = Prisma.TransactionClient | typeof db

export const SETTING_COMMISSION_DEFAULT = "commission.default"

/** Read a setting that must be an integer in [min, max]; null if absent/corrupt. */
export async function readSettingInt(
  tx: Tx,
  key: string,
  bounds: { min: number; max: number },
): Promise<number | null> {
  const row = await tx.platformSetting.findUnique({ where: { key } })
  const v = row?.valueJson as unknown
  if (
    typeof v === "number" &&
    Number.isInteger(v) &&
    v >= bounds.min &&
    v <= bounds.max
  ) {
    return v
  }
  return null
}

/** Upsert an integer setting (validated first — corrupt rows are refused). */
export async function writeSettingInt(
  tx: Tx,
  key: string,
  value: number,
  bounds: { min: number; max: number },
): Promise<void> {
  if (!Number.isInteger(value) || value < bounds.min || value > bounds.max) {
    throw new Error(`setting ${key}: ${value} out of bounds`)
  }
  await tx.platformSetting.upsert({
    where: { key },
    create: { key, valueJson: value },
    update: { valueJson: value },
  })
}

/** All settings rows (the fees console listing). */
export async function listSettings(tx: Tx = db) {
  return tx.platformSetting.findMany({ orderBy: { key: "asc" } })
}
