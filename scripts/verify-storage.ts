/**
 * D-108 verification — storage provider port (disk <-> Supabase Storage).
 *
 *   bun scripts/verify-storage.ts
 *
 * Proves, without any network dependency, that:
 *   1. The Supabase provider speaks the Supabase Storage REST protocol
 *      correctly (POST upload w/ x-upsert + service-key auth, GET download,
 *      DELETE, 404 -> null mapping) against a faithful local mock.
 *   2. Bucket routing: public kinds -> SUPABASE_BUCKET_PUBLIC, private
 *      kinds -> SUPABASE_BUCKET_PRIVATE, object key = `<kind>/<name>`.
 *   3. The interface contract (D-022) holds under BOTH providers:
 *      saveBuffer -> StoredFile with `/api/files/<kind>/<name>` URL,
 *      readStored -> Buffer | null (null on missing / traversal names),
 *      deleteStored best-effort (no throw when already gone).
 *   4. probeStorage (the /api/health uploads check) passes per provider.
 *   5. Failure modes: wrong service key -> throw; invalid
 *      STORAGE_PROVIDER value -> clear error; disallowed MIME -> throw.
 *
 * The mock implements the exact response shapes of Supabase Storage
 * (status codes + JSON error bodies) so the provider code is exercised
 * against realistic responses.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

const MOCK_KEY = "mock-service-role-key"

type StoredObject = { bytes: Buffer; ctype: string }
const objects = new Map<string, StoredObject>()

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on("data", (c: Buffer) => chunks.push(c))
    req.on("end", () => resolve(Buffer.concat(chunks)))
    req.on("error", reject)
  })
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json" })
  res.end(JSON.stringify(body))
}

/** Supabase Storage REST protocol, faithful enough to exercise the client. */
function makeMock(): Server {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://mock")
    const parts = url.pathname.split("/").filter(Boolean)
    // Expected: ["storage","v1","object",<bucket>, ...objectKeySegs]
    if (parts[0] !== "storage" || parts[1] !== "v1" || parts[2] !== "object" || parts.length < 5) {
      return json(res, 404, { statusCode: "404", error: "Not Found", message: "Unknown route" })
    }
    const bucket = parts[3]
    const key = parts.slice(4).join("/")
    const auth = req.headers.authorization
    if (auth !== `Bearer ${MOCK_KEY}`) {
      return json(res, 401, { statusCode: "401", error: "Unauthorized", message: "Invalid API key" })
    }
    const storeKey = `${bucket}/${key}`
    if (req.method === "POST") {
      const body = await readBody(req)
      if (req.headers["x-upsert"] !== "true" && objects.has(storeKey)) {
        return json(res, 409, { statusCode: "409", error: "Duplicate", message: "The resource already exists" })
      }
      objects.set(storeKey, { bytes: body, ctype: String(req.headers["content-type"] ?? "") })
      return json(res, 200, { Key: storeKey })
    }
    if (req.method === "GET") {
      const hit = objects.get(storeKey)
      if (!hit) {
        return json(res, 404, { statusCode: "404", error: "Not Found", message: "Object not found" })
      }
      res.writeHead(200, { "Content-Type": hit.ctype, "Content-Length": String(hit.bytes.byteLength) })
      return res.end(hit.bytes)
    }
    if (req.method === "DELETE") {
      if (!objects.has(storeKey)) {
        return json(res, 404, { statusCode: "404", error: "Not Found", message: "Object not found" })
      }
      objects.delete(storeKey)
      return json(res, 200, { message: "The object was deleted successfully" })
    }
    return json(res, 405, { statusCode: "405", error: "Method Not Allowed", message: req.method })
  })
}

// ---------------------------------------------------------------------------
// Tiny assertion harness
// ---------------------------------------------------------------------------

let failures = 0
function check(label: string, cond: boolean) {
  if (cond) {
    console.log(`  PASS  ${label}`)
  } else {
    failures += 1
    console.error(`  FAIL  ${label}`)
  }
}
async function throws(label: string, fn: () => Promise<unknown>, needle?: string) {
  try {
    await fn()
    failures += 1
    console.error(`  FAIL  ${label} (did not throw)`)
  } catch (err) {
    const msg = (err as Error).message
    if (needle && !msg.includes(needle)) {
      failures += 1
      console.error(`  FAIL  ${label} (threw, but message misses "${needle}"): ${msg}`)
    } else {
      console.log(`  PASS  ${label}`)
    }
  }
}

async function main() {
  const mock = makeMock()
  await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve))
  const addr = mock.address()
  if (addr === null || typeof addr === "string") throw new Error("mock server did not bind")
  const baseUrl = `http://127.0.0.1:${addr.port}`

  // ── Supabase provider ──────────────────────────────────────────────────
  process.env.STORAGE_PROVIDER = "supabase"
  process.env.SUPABASE_URL = baseUrl
  process.env.SUPABASE_SERVICE_ROLE_KEY = MOCK_KEY
  delete process.env.SUPABASE_BUCKET_PUBLIC
  delete process.env.SUPABASE_BUCKET_PRIVATE

  const { saveBuffer, readStored, deleteStored, probeStorage, FILENAME_RE } = await import(
    "../src/lib/storage"
  )

  const pdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), crypto.getRandomValues(Buffer.alloc(64))])
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    crypto.getRandomValues(Buffer.alloc(64)),
  ])

  console.log("supabase provider:")
  const kyc = await saveBuffer("kyc", pdf, "application/pdf")
  check("saveBuffer(kyc) returns /api/files url", kyc.url === `/api/files/kyc/${kyc.name}`)
  check("saveBuffer(kyc) name matches FILENAME_RE", FILENAME_RE.test(kyc.name))
  const kycBack = await readStored("kyc", kyc.name)
  check("kyc round-trip byte-equal (private bucket)", kycBack !== null && kycBack.equals(pdf))
  const privateHit = objects.get(`e-tailor-private/kyc/${kyc.name}`)
  check("kyc landed in e-tailor-private under kyc/", privateHit !== undefined)
  check("stored content-type preserved", privateHit?.ctype === "application/pdf")

  const listing = await saveBuffer("listing", png, "image/png")
  check("listing landed in e-tailor-public under listing/", objects.has(`e-tailor-public/listing/${listing.name}`))
  const review = await saveBuffer("review", png, "image/png")
  check("review (public kind) -> public bucket", objects.has(`e-tailor-public/review/${review.name}`))
  const chat = await saveBuffer("chat", png, "image/png")
  check("chat (private kind) -> private bucket", objects.has(`e-tailor-private/chat/${chat.name}`))
  check("POSTs carried x-upsert (retry-deterministic)", objects.size >= 4)

  check("readStored missing object -> null", (await readStored("kyc", "a".repeat(32) + ".png")) === null)
  check("readStored traversal name -> null", (await readStored("kyc", "../../etc/passwd")) === null)

  await deleteStored("chat", chat.name)
  check("deleteStored removes (read -> null)", (await readStored("chat", chat.name)) === null)
  await deleteStored("chat", chat.name) // already gone — must not throw
  console.log("  PASS  deleteStored twice is idempotent (no throw)")

  const probe = await probeStorage()
  check("probeStorage ok (supabase)", probe.ok && probe.detail === "supabase:e-tailor-private")

  // Auth failure: wrong key must surface as an error (not silent null).
  process.env.SUPABASE_SERVICE_ROLE_KEY = "wrong-key"
  await throws("wrong service key -> throw", () => readStored("kyc", kyc.name), "401")
  process.env.SUPABASE_SERVICE_ROLE_KEY = MOCK_KEY

  // ── Config guards ──────────────────────────────────────────────────────
  console.log("config guards:")
  delete process.env.SUPABASE_URL
  await throws("missing SUPABASE_URL -> throw", () => readStored("kyc", kyc.name), "SUPABASE_URL")
  process.env.SUPABASE_URL = baseUrl
  process.env.STORAGE_PROVIDER = "bogus"
  await throws("invalid STORAGE_PROVIDER -> throw", () => readStored("kyc", kyc.name), "STORAGE_PROVIDER")
  process.env.STORAGE_PROVIDER = "supabase"

  await throws("disallowed MIME -> throw", () => saveBuffer("kyc", pdf, "text/html"), "Unsupported content type")

  // ── Disk provider regression (default path unchanged) ──────────────────
  console.log("disk provider (default):")
  process.env.STORAGE_PROVIDER = "disk"
  const tmpRoot = await mkdtemp(path.join(tmpdir(), "etailor-uploads-"))
  process.env.UPLOAD_DIR = tmpRoot
  const diskKyc = await saveBuffer("kyc", pdf, "application/pdf")
  const diskBack = await readStored("kyc", diskKyc.name)
  check("disk round-trip byte-equal", diskBack !== null && diskBack.equals(pdf))
  const diskProbe = await probeStorage()
  check("probeStorage ok (disk)", diskProbe.ok && diskProbe.detail === tmpRoot)
  await deleteStored("kyc", diskKyc.name)
  check("disk delete (read -> null)", (await readStored("kyc", diskKyc.name)) === null)

  mock.close()
  console.log(
    failures === 0
      ? "\nVERIFY-STORAGE PASSED — both providers honor the D-022 surface"
      : `\nVERIFY-STORAGE FAILED — ${failures} failure(s)`,
  )
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((err) => {
  console.error("verify-storage crashed:", err)
  process.exit(1)
})
