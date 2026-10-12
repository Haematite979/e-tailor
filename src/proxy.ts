/**
 * Next.js proxy (formerly middleware) — Step 4 route protection.
 *
 * Coarse gate only: it bounces tokenless visitors off the private areas to
 * the sign-in page (with a callback URL). Role enforcement happens in the
 * area layouts against the database (src/lib/rbac.ts), so a stale token can
 * never grant access it shouldn't.
 */
import { NextResponse, type NextRequest } from "next/server"
import { getToken } from "next-auth/jwt"

export default async function proxy(request: NextRequest) {
  const token = await getToken({ req: request, secret: process.env.NEXTAUTH_SECRET })
  if (!token) {
    const signin = new URL("/signin", request.url)
    signin.searchParams.set("callbackUrl", request.nextUrl.pathname)
    return NextResponse.redirect(signin)
  }
  return NextResponse.next()
}

export const config = {
  matcher: ["/account/:path*", "/studio/:path*", "/admin/:path*"],
}
