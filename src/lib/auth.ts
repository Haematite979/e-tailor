/**
 * NextAuth configuration (Step 4).
 *
 * - Credentials provider implementing the spec's phone-OTP sign-in
 *   (Section 1: "phone OTP + email + Google" — email/Google providers are
 *   added when real keys exist; the providers array is the only touch point).
 * - JWT session strategy: the token carries identity only (id). Roles are
 *   NEVER trusted from the token — RBAC helpers re-read them from the DB
 *   (Section 13: server-side authorization on every route/action).
 * - New phones sign up implicitly with the CUSTOMER role (Section 3.1:
 *   "sign-up by phone OTP", browsing needs no account).
 */
import type { NextAuthOptions } from "next-auth"
import CredentialsProvider from "next-auth/providers/credentials"

import { db } from "@/lib/db"
import { normalizeNgPhone } from "@/lib/phone"
import { verifyOtp } from "@/lib/otp"
import type { Role } from "@/lib/types"

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt", maxAge: 30 * 24 * 60 * 60 },
  secret: process.env.NEXTAUTH_SECRET,
  pages: { signIn: "/signin" },
  providers: [
    CredentialsProvider({
      id: "phone-otp",
      name: "Phone OTP",
      credentials: {
        phone: { label: "Phone number", type: "tel" },
        code: { label: "6-digit code", type: "text" },
      },
      async authorize(raw) {
        const phone = typeof raw?.phone === "string" ? normalizeNgPhone(raw.phone) : null
        const code = typeof raw?.code === "string" ? raw.code.trim() : ""
        if (!phone || !/^\d{6}$/.test(code)) return null

        const verified = await verifyOtp(phone, code)
        if (!verified.ok) return null

        // Find or create the user. Unique(phone) races are settled by
        // catching P2002 and re-reading.
        let user = await db.user.findUnique({ where: { phone } })
        if (!user) {
          try {
            user = await db.user.create({
              data: { phone, roles: ["CUSTOMER"] as Role[] },
            })
            await db.auditLog.create({
              data: {
                actorId: user.id,
                action: "user.signup",
                target: user.id,
                meta: { method: "phone-otp", phone },
              },
            })
          } catch (e) {
            if ((e as { code?: string }).code === "P2002") {
              user = (await db.user.findUnique({ where: { phone } })) ?? null
            } else {
              throw e
            }
          }
        }
        if (!user) return null
        return { id: user.id, name: user.name, email: user.email, phone: user.phone }
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id
        token.phone = (user as { phone?: string | null }).phone ?? null
      }
      return token
    },
    async session({ session, token }) {
      if (session.user && token.id) {
        session.user.id = token.id
        session.user.phone = (token.phone as string | null) ?? null
      }
      return session
    },
  },
}
