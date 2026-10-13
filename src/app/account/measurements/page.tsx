import type { Metadata } from "next"

import { MeasurementProfiles } from "@/components/account/measurement-profiles"
import { db } from "@/lib/db"
import { requireUser } from "@/lib/rbac"
import type { MeasurementUnit } from "@/lib/measurements"

export const metadata: Metadata = { title: "Measurement profiles" }

/**
 * Saved measurement profiles (Step 8, spec 3.4). Profiles are generic
 * across categories; checkout asks for exactly the fields the chosen
 * services require and prefills them from the selected profile.
 */
export default async function MeasurementsPage() {
  const user = await requireUser("/account/measurements")

  const rows = await db.measurementProfile.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      label: true,
      unit: true,
      data: true,
      version: true,
      updatedAt: true,
    },
  })

  const profiles = rows.map((r) => ({
    id: r.id,
    label: r.label,
    unit: (r.unit === "in" ? "in" : "cm") as MeasurementUnit,
    data: (r.data ?? {}) as Record<string, number>,
    version: r.version,
    updatedAt: r.updatedAt.toISOString(),
  }))

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 px-4 py-10 sm:px-6">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Measurement profiles</h1>
        <p className="text-body text-muted-foreground">
          Save measurements once, reuse them at every checkout. Each order
          keeps a frozen copy — later edits never change an order already
          placed.
        </p>
      </header>
      <MeasurementProfiles profiles={profiles} />
    </div>
  )
}
