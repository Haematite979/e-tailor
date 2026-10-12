/**
 * Phone OTP utilities (Step 4).
 *
 * - Nigerian phone normalization to E.164 (+234…).
 * - 6-digit codes from crypto.randomInt, stored as sha256(code:phone:pepper).
 * - Single active code per phone; 10-minute expiry; max 5 verify attempts;
 *   consumed atomically so a code can only ever complete one sign-in.
 */
import { createHash, randomInt, timingSafeEqual } from "node:crypto"

import { db } from "@/lib/db"

export const OTP_TTL_SEC = 10 * 60
export const OTP_MAX_ATTEMPTS = 5

/** Left-padded 6-digit code. */
export function generateCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0")
}

function pepper(): string {
  const p = process.env.OTP_PEPPER
  if (!p) throw new Error("OTP_PEPPER is not set — add it to .env")
  return p
}

export function hashCode(phone: string, code: string): string {
  return createHash("sha256").update(`${code}:${phone}:${pepper()}`).digest("hex")
}

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex")
  const bb = Buffer.from(b, "hex")
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

/**
 * Issue a new OTP for a phone: consume any previous active code, prune
 * long-expired rows, insert the fresh (hashed) code, and return the plain
 * code so the caller can hand it to the SMS provider.
 * Phone normalization lives in src/lib/phone.ts (client-safe).
 */
export async function issueOtp(phone: string): Promise<string> {
  const code = generateCode()
  const now = new Date()
  await db.otpCode.deleteMany({ where: { phone, consumedAt: null } })
  // opportunistic sweep of stale rows (older than 1h)
  await db.otpCode.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 3_600_000) } } })
  await db.otpCode.create({
    data: {
      phone,
      codeHash: hashCode(phone, code),
      expiresAt: new Date(now.getTime() + OTP_TTL_SEC * 1000),
    },
  })
  return code
}

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "NOT_FOUND" | "EXPIRED" | "TOO_MANY_ATTEMPTS" | "MISMATCH" }

/**
 * Verify a code against the active row for a phone. Attempt counting and
 * consumption are atomic, so parallel guesses can't reuse a burned code.
 */
export async function verifyOtp(phone: string, code: string): Promise<VerifyResult> {
  const active = await db.otpCode.findFirst({
    where: { phone, consumedAt: null },
    orderBy: { createdAt: "desc" },
  })
  if (!active) return { ok: false, reason: "NOT_FOUND" }
  if (active.expiresAt < new Date()) return { ok: false, reason: "EXPIRED" }
  if (active.attempts >= OTP_MAX_ATTEMPTS) return { ok: false, reason: "TOO_MANY_ATTEMPTS" }

  if (!safeEqualHex(active.codeHash, hashCode(phone, code))) {
    // atomic increment — concurrent bad guesses all count
    await db.otpCode.update({
      where: { id: active.id },
      data: { attempts: { increment: 1 } },
    })
    return { ok: false, reason: "MISMATCH" }
  }

  // Atomic consume: only one racing request wins (updateMany filters on
  // consumedAt: null, so a second caller gets count 0 and fails).
  const consumed = await db.otpCode.updateMany({
    where: { id: active.id, consumedAt: null },
    data: { consumedAt: new Date() },
  })
  if (consumed.count === 0) return { ok: false, reason: "NOT_FOUND" }
  return { ok: true }
}
