"use server"

/**
 * Address book actions (Step 8, spec 3.10: "Address book with map
 * pin"). Security follows the house pattern: session re-check,
 * structural ownership (userId in WHERE), zod-validated input. Setting
 * a default clears the others in one transaction so the invariant
 * "at most one default" holds.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"

import { db } from "@/lib/db"
import { logAudit } from "@/lib/audit"
import { getCurrentUser } from "@/lib/rbac"

export type AddressActionResult =
  | { ok: true; id: string }
  | { ok: false; error: string; field?: string }

const MAX_ADDRESSES = 10

const addressSchema = z.object({
  id: z.string().min(6).max(40).nullable(),
  line1: z
    .string()
    .trim()
    .min(5, "Give the street address — at least 5 characters.")
    .max(160),
  city: z.string().trim().min(2, "City is required.").max(60),
  state: z.string().trim().min(2, "State is required.").max(60),
  phone: z
    .string()
    .trim()
    .max(20)
    .refine((v) => v === "" || /^[+0-9][0-9\s-]{6,19}$/.test(v), {
      message: "That phone number doesn't look right.",
    })
    .transform((v) => (v === "" ? null : v)),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  isDefault: z.boolean(),
})

export async function saveAddressAction(input: unknown): Promise<AddressActionResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const parsed = addressSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { ok: false, error: issue.message, field: String(issue.path[0] ?? "") }
  }
  const data = parsed.data

  if (!data.id) {
    const count = await db.address.count({ where: { userId: user.id } })
    if (count >= MAX_ADDRESSES) {
      return { ok: false, error: "Up to 10 addresses — remove one first." }
    }
  }

  const result = await db.$transaction(async (tx) => {
    let addressId: string

    if (data.id) {
      const existing = await tx.address.findFirst({
        where: { id: data.id, userId: user.id },
        select: { id: true },
      })
      if (!existing) throw new Error("NOT_FOUND")

      await tx.address.update({
        where: { id: existing.id },
        data: {
          line1: data.line1,
          city: data.city,
          state: data.state,
          phone: data.phone,
          lat: data.lat,
          lng: data.lng,
        },
      })
      addressId = existing.id
    } else {
      const created = await tx.address.create({
        data: {
          userId: user.id,
          line1: data.line1,
          city: data.city,
          state: data.state,
          phone: data.phone,
          lat: data.lat,
          lng: data.lng,
        },
        select: { id: true },
      })
      addressId = created.id
    }

    // "Default" is exclusive per customer — clear the others first.
    if (data.isDefault) {
      await tx.address.updateMany({
        where: { userId: user.id, isDefault: true, id: { not: addressId } },
        data: { isDefault: false },
      })
      await tx.address.update({ where: { id: addressId }, data: { isDefault: true } })
    }

    return addressId
  })

  await logAudit(user.id, data.id ? "address.update" : "address.create", `address:${result}`, {
    city: data.city,
  })
  revalidatePath("/account/addresses")
  revalidatePath("/account")
  return { ok: true, id: result }
}

export async function setDefaultAddressAction(id: string): Promise<AddressActionResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const existing = await db.address.findFirst({
    where: { id, userId: user.id },
    select: { id: true },
  })
  if (!existing) return { ok: false, error: "Address not found." }

  await db.$transaction([
    db.address.updateMany({
      where: { userId: user.id, isDefault: true },
      data: { isDefault: false },
    }),
    db.address.update({ where: { id: existing.id }, data: { isDefault: true } }),
  ])

  await logAudit(user.id, "address.default", `address:${existing.id}`, {})
  revalidatePath("/account/addresses")
  return { ok: true, id: existing.id }
}

export async function deleteAddressAction(id: string): Promise<AddressActionResult> {
  const user = await getCurrentUser()
  if (!user) return { ok: false, error: "Your session expired — sign in again." }

  const existing = await db.address.findFirst({
    where: { id, userId: user.id },
    select: { id: true, city: true, isDefault: true },
  })
  if (!existing) return { ok: false, error: "Address not found." }

  // Orders keep their fulfilment data — deliveryAddressId is SetNull,
  // and the order's snapshot section shows the address text at placement.
  await db.address.delete({ where: { id: existing.id } })
  await logAudit(user.id, "address.delete", `address:${existing.id}`, { city: existing.city })
  revalidatePath("/account/addresses")
  revalidatePath("/account")
  return { ok: true, id: existing.id }
}
