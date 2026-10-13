/**
 * GET /api/favorites?kind=tailor&id=… — save state for one target.
 *
 * Cached public pages (storefront, service, home) can't know the session
 * server-side, so SaveButton self-hydrates from here on mount. Dynamic
 * pages (/search, /account/saved) pass the state down from the server
 * instead. One tiny query per call; batch when the catalogue grows
 * (noted in DECISIONS.md D-033).
 */
import { NextResponse } from "next/server"

import { db } from "@/lib/db"
import { getCurrentUser } from "@/lib/rbac"

export async function GET(request: Request) {
  const user = await getCurrentUser()
  if (!user) return NextResponse.json({ saved: false, signedIn: false })

  const url = new URL(request.url)
  const kind = url.searchParams.get("kind")
  const id = url.searchParams.get("id")
  if ((kind !== "tailor" && kind !== "listing") || !id) {
    return NextResponse.json({ error: "kind and id required" }, { status: 400 })
  }

  const favorite = await db.favorite.findFirst({
    where:
      kind === "tailor"
        ? { userId: user.id, tailorId: id }
        : { userId: user.id, listingId: id },
    select: { id: true },
  })
  return NextResponse.json({ saved: favorite !== null, signedIn: true })
}
