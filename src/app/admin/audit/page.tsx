import type { Metadata } from "next"

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ci, db } from "@/lib/db"

export const metadata: Metadata = { title: "Audit log — Admin" }
export const dynamic = "force-dynamic"

const PAGE_SIZE = 50

/**
 * Audit log console (Step 15, D-085, spec 3.12 "Audit log of every
 * admin action" — plus the product events that landed here since Step
 * 5: KYC file views, uploads, leakage nudges, review reports). Latest
 * first; action-prefix + actor filters; meta rendered as chips.
 */
export default async function AdminAuditPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; actor?: string; page?: string }>
}) {
  const sp = await searchParams
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 40) : ""
  const actor = typeof sp.actor === "string" ? sp.actor.trim().slice(0, 40) : ""
  const pageNo = Math.max(1, Math.min(50, Number.parseInt(typeof sp.page === "string" ? sp.page : "1", 10) || 1))

  const where = {
    ...(q ? { action: { startsWith: q, ...ci() } } : {}),
    ...(actor
      ? {
          OR: [
            { actor: { name: { contains: actor, ...ci() } } },
            { actor: { phone: { contains: actor, ...ci() } } },
          ],
        }
      : {}),
  }

  const [entries, total] = await Promise.all([
    db.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (pageNo - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: {
        id: true,
        action: true,
        target: true,
        meta: true,
        createdAt: true,
        actor: { select: { name: true, phone: true, roles: true } },
      },
    }),
    db.auditLog.count({ where }),
  ])

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const link = (p: number) =>
    `/admin/audit?page=${p}${q ? `&q=${encodeURIComponent(q)}` : ""}${actor ? `&actor=${encodeURIComponent(actor)}` : ""}`

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="font-display text-h2">Audit log</h1>
        <p className="text-body text-muted-foreground">
          {total} entries — append-only, written by every admin action and
          key product event.
        </p>
      </header>

      <form action="/admin/audit" method="get" className="flex flex-wrap gap-2">
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder="Action prefix (e.g. admin., review.)"
          aria-label="Filter by action prefix"
          className="h-9 min-w-40 flex-1 rounded-md border border-border bg-surface px-3 text-small text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        />
        <input
          type="search"
          name="actor"
          defaultValue={actor}
          placeholder="Actor name or phone"
          aria-label="Filter by actor"
          className="h-9 min-w-40 flex-1 rounded-md border border-border bg-surface px-3 text-small text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        />
        <button
          type="submit"
          className="h-9 rounded-md border border-border px-3 text-small font-medium text-foreground hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Filter
        </button>
      </form>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>
            Page {pageNo} of {pages}
          </CardTitle>
          <CardDescription>
            {entries.length} entries · newest first{q ? ` · action starts with “${q}”` : ""}
            {actor ? ` · actor matches “${actor}”` : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col divide-y divide-border">
          {entries.length === 0 ? (
            <p className="py-6 text-center text-small text-muted-foreground">No entries match.</p>
          ) : (
            entries.map((e) => {
              const meta = (e.meta ?? {}) as Record<string, unknown>
              const chips = Object.entries(meta).slice(0, 6)
              const roles = Array.isArray(e.actor.roles) ? (e.actor.roles as string[]) : []
              return (
                <div key={e.id} className="flex flex-col gap-1 py-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="flex flex-wrap items-baseline gap-2 text-small">
                      <span className="font-mono text-xs font-medium text-foreground">{e.action}</span>
                      <span className="font-mono text-xs text-muted-foreground">{e.target}</span>
                    </p>
                    <p className="shrink-0 text-small text-muted-foreground">
                      {e.actor.name ?? e.actor.phone ?? "system"}
                      {roles.includes("ADMIN") ? " · admin" : ""} ·{" "}
                      {new Intl.DateTimeFormat("en-NG", { dateStyle: "short", timeStyle: "short" }).format(e.createdAt)}
                    </p>
                  </div>
                  {chips.length > 0 ? (
                    <p className="flex flex-wrap gap-1.5">
                      {chips.map(([k, v]) => (
                        <span
                          key={k}
                          className="rounded-full bg-surface-2 px-2 py-0.5 font-mono text-xs text-muted-foreground"
                        >
                          {k}={typeof v === "object" ? JSON.stringify(v) : String(v)}
                        </span>
                      ))}
                    </p>
                  ) : null}
                </div>
              )
            })
          )}
        </CardContent>
      </Card>

      {pages > 1 ? (
        <div className="flex items-center justify-between">
          {pageNo > 1 ? (
            <a
              href={link(pageNo - 1)}
              className="text-small text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              ← Newer
            </a>
          ) : (
            <span />
          )}
          {pageNo < pages ? (
            <a
              href={link(pageNo + 1)}
              className="text-small text-accent-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Older →
            </a>
          ) : (
            <span />
          )}
        </div>
      ) : null}
    </div>
  )
}
