"use client"

/**
 * Address book manager (Step 8, spec 3.10). Inline create/edit with the
 * keyless map picker; an exclusive default; hold-to-confirm delete
 * (orders keep working — the FK is SetNull).
 */
import * as React from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import {
  deleteAddressAction,
  setDefaultAddressAction,
} from "@/app/actions/addresses"
import { AddressForm, type AddressDraft } from "@/components/account/address-form"
import { HoldConfirmButton } from "@/components/hold-confirm-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { HugeiconsIcon } from "@hugeicons/react"
import { Add01Icon, Call02Icon, Location01Icon, PencilEdit01Icon, StarIcon } from "@hugeicons/core-free-icons"

export type AddressView = {
  id: string
  line1: string
  city: string
  state: string
  lat: number | null
  lng: number | null
  phone: string
  isDefault: boolean
}

export function AddressBook({ addresses }: { addresses: AddressView[] }) {
  const router = useRouter()
  const [editing, setEditing] = React.useState<AddressDraft | null>(null)

  async function makeDefault(id: string) {
    const res = await setDefaultAddressAction(id)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    router.refresh()
  }

  async function remove(id: string) {
    const res = await deleteAddressAction(id)
    if (!res.ok) {
      toast.error(res.error)
      return
    }
    toast.success("Address deleted")
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-small text-muted-foreground">
          {addresses.length === 0
            ? "No addresses yet — add one to speed up delivery checkouts."
            : `${addresses.length} address${addresses.length === 1 ? "" : "es"}${addresses.some((a) => a.isDefault) ? " · one default" : ""}`}
        </p>
        <Button onClick={() => setEditing({ id: null, line1: "", city: "", state: "", phone: "", lat: null, lng: null, isDefault: addresses.length === 0 })}>
          <HugeiconsIcon icon={Add01Icon} className="size-4" aria-hidden="true" /> Add address
        </Button>
      </div>

      {editing ? (
        <Card className="border-accent/40">
          <CardContent className="p-4 sm:p-6">
            <AddressForm
              key={editing.id ?? "new"}
              initial={editing}
              onCancel={() => setEditing(null)}
              onSaved={() => {
                setEditing(null)
                router.refresh()
              }}
            />
          </CardContent>
        </Card>
      ) : null}

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {addresses.map((a) => (
          <li key={a.id}>
            <Card className="h-full">
              <CardContent className="flex h-full flex-col gap-3 p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-col gap-1">
                    <p className="font-medium text-foreground">{a.line1}</p>
                    <p className="text-small text-muted-foreground">
                      {a.city}, {a.state}
                    </p>
                    {a.phone ? (
                      <p className="tnum flex items-center gap-1.5 text-small text-muted-foreground">
                        <HugeiconsIcon icon={Call02Icon} className="size-3.5" aria-hidden="true" />
                        {a.phone}
                      </p>
                    ) : null}
                  </div>
                  {a.isDefault ? <Badge>Default</Badge> : null}
                </div>

                {a.lat !== null && a.lng !== null ? (
                  <p className="tnum flex items-center gap-1.5 text-small text-muted-foreground">
                    <HugeiconsIcon icon={Location01Icon} className="size-3.5 shrink-0" aria-hidden="true" />
                    Pin {a.lat.toFixed(4)}, {a.lng.toFixed(4)}
                  </p>
                ) : null}

                <div className="mt-auto flex flex-wrap items-center gap-2">
                  <Button variant="secondary" onClick={() => setEditing({ ...a, id: a.id })}>
                    <HugeiconsIcon icon={PencilEdit01Icon} className="size-4" aria-hidden="true" /> Edit
                  </Button>
                  {!a.isDefault ? (
                    <Button
                      variant="ghost"
                      onClick={() => void makeDefault(a.id)}
                      aria-label={`Make ${a.line1} the default address`}
                    >
                      <HugeiconsIcon icon={StarIcon} className="size-4" aria-hidden="true" /> Make default
                    </Button>
                  ) : null}
                  <HoldConfirmButton
                    label="Delete"
                    onConfirm={() => void remove(a.id)}
                    className="pressable ml-auto flex h-11 items-center justify-center rounded-md border border-border bg-surface px-4 text-small font-medium text-muted-foreground hover:bg-danger/10 hover:text-danger"
                  />
                </div>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  )
}
