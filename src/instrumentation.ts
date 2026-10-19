/**
 * Sentry instrumentation — RUNTIME-ONLY, zero build footprint (Step 17,
 * D-098).
 *
 * Next.js calls register() once when the server process boots. The
 * @sentry/node import is DYNAMIC and strictly behind SENTRY_DSN, so:
 *   - no DSN            → nothing loads, nothing initialises, no cost
 *   - DSN set           → runtime error capture + unhandled rejections
 *
 * Deliberately NOT done (recorded in D-098): the withSentryConfig build
 * wrapper (would touch next.config for a benefit we don't need yet),
 * client-side Sentry, performance tracing (tracesSampleRate 0), and
 * source-map upload. Adding any of those later is additive.
 *
 * onRequestError is Next 15+'s hook for errors that escape a request
 * (both App Router pages and route handlers) — forwarded to Sentry only
 * when initialised.
 */

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  if (!process.env.SENTRY_DSN) return

  try {
    const Sentry = await import("@sentry/node")
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.SENTRY_ENVIRONMENT ?? "production",
      tracesSampleRate: 0, // runtime errors only — no perf sampling
      // v11 note: request PII is OFF unless requestDataIntegration is
      // explicitly added — we deliberately don't add it (D-098).
    })
    console.log("[sentry] runtime monitoring initialised")
  } catch (err) {
    // DSN set but the package is missing/broken — say it loudly, run on.
    console.warn(
      "[sentry] SENTRY_DSN is set but @sentry/node failed to load — running unmonitored:",
      (err as Error).message,
    )
  }
}

export const onRequestError = async (
  error: unknown,
  request: { path: string; method: string; headers: Record<string, string | string[]> },
  context: { routerKind: string; routePath: string; routeType: string },
): Promise<void> => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return
  if (!process.env.SENTRY_DSN) return
  try {
    // @sentry/node v11 has no captureRequestError (that's the
    // @sentry/nextjs build-time API) — forward the same information as
    // a scoped exception instead. Runtime-only, same effect.
    const Sentry = await import("@sentry/node")
    Sentry.captureException(error, {
      contexts: {
        nextjs: {
          routerKind: context.routerKind,
          routePath: context.routePath,
          routeType: context.routeType,
        },
        request: { method: request.method, path: request.path },
      },
    })
  } catch {
    // Never let monitoring itself break error handling.
  }
}
