/**
 * GET /api/events — per-session Server-Sent Events stream (Step 11).
 *
 * One channel per signed-in user carrying the Step 11 event types
 * (message, notification, read, typing, notifications-read). The
 * EventSource on the client auto-reconnects; on reconnect the client
 * refetches whatever it missed (badges + open conversation), so no
 * server-side replay buffer is needed.
 *
 * Heartbeat comment every 25s keeps proxies from timing the connection
 * out. Auth is the session cookie — unauthenticated requests get a 401
 * before the stream starts.
 */
import { getCurrentUser } from "@/lib/rbac"
import { subscribe, type BusEvent } from "@/lib/events"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const HEARTBEAT_MS = 25_000

export async function GET(request: Request) {
  const user = await getCurrentUser()
  if (!user) {
    return new Response("Unauthorized", { status: 401 })
  }

  const encoder = new TextEncoder()

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false
      const write = (chunk: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          closed = true
        }
      }

      // Named events so the client can subscribe per type; `data` is JSON.
      const send = (event: BusEvent) => {
        write(`event: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n\n`)
      }

      write(`retry: 3000\n\n`) // client-side reconnect backoff
      write(`event: ready\ndata: ${JSON.stringify({ userId: user.id })}\n\n`)

      const unsubscribe = subscribe(user.id, send)

      const heartbeat = setInterval(() => write(`: heartbeat ${Date.now()}\n\n`), HEARTBEAT_MS)

      const cleanup = () => {
        if (closed) return
        closed = true
        clearInterval(heartbeat)
        unsubscribe()
        try {
          controller.close()
        } catch {
          // already closed by the platform
        }
      }
      request.signal.addEventListener("abort", cleanup)
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no", // disable nginx buffering when proxied
    },
  })
}
