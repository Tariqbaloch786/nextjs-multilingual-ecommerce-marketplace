/**
 * Auth.js (next-auth v5) for the Node runtime: passwordless sign-in with a
 * one-time code (Credentials provider "otp") and, when configured, Google.
 *
 *   import { auth, signIn, signOut, unstable_update } from "@/auth";
 *
 * Sessions are JWTs (required by the Credentials provider). The jwt callback
 * stores `uid`, `role`, `phone` and `preferredLocale` and reloads them from
 * the database on sign-in, on `unstable_update()` / `useSession().update()`
 * and when the copy is older than 5 minutes (TOKEN_REFRESH_INTERVAL_MS);
 * blocked accounts (User.isBlocked) get no session and lose an existing one;
 * the session callback (shared with the edge middleware) lives in
 * src/auth.config.ts. Pages and actions should use `getSessionUser()` from
 * src/lib/auth/session.ts rather than reading the session directly.
 *
 * A rejected code reaches the client as `CredentialsSignin` with `code` set to
 * an `OtpSignInErrorCode` (`signIn("otp", { redirect: false })` from
 * next-auth/react returns `{ error: "CredentialsSignin", code }`; the server
 * `signIn` throws an `OtpSignInError`).
 */
import NextAuth, { CredentialsSignin } from "next-auth";
import type { JWT } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { cookies } from "next/headers";
import { z } from "zod";
import { authConfig } from "@/auth.config";
import { DEFAULT_LOCALE, isLocaleCode } from "@/config/site";
import { routing } from "@/i18n/routing";
import { createAuthAdapter, lookupUserByEmail, toUserId } from "@/lib/auth/adapter";
import { OtpIdentifierConflictError, resolveOtpUser, verifyOtp, type OtpSignInErrorCode } from "@/lib/auth/otp";
import { googleAuthEnabled } from "@/lib/env";
import { fromDbLocale, toDbLocale } from "@/lib/i18n-db";
import { normalizeEmail, parseIdentifier } from "@/lib/identifier";
import { prisma } from "@/lib/prisma";
import { ipFromHeaders } from "@/lib/request-ip";

export type { OtpSignInErrorCode } from "@/lib/auth/otp";

/** Thrown from `authorize()`; Auth.js forwards `code` to the client unchanged. */
export class OtpSignInError extends CredentialsSignin {
  constructor(code: OtpSignInErrorCode) {
    super(code);
    this.code = code;
  }
}

const otpCredentialsSchema = z.object({
  identifier: z.string().max(200),
  code: z.string().max(16),
  locale: z.string().max(10).optional(),
});

const LOCALE_COOKIE =
  typeof routing.localeCookie === "object" && routing.localeCookie.name ? routing.localeCookie.name : "NEXT_LOCALE";

/**
 * How long the role / profile copied into the JWT is trusted before the jwt
 * callback reloads it (on the next session read on the Node runtime, e.g. the
 * client's /api/auth/session fetch). The middleware gates /{locale}/admin by
 * the JWT role, so a promotion to SELLER / ADMIN reaches it within this time;
 * pages and actions never rely on it (they re-read the user from the DB).
 */
const TOKEN_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

/** Where a blocked Google sign-in lands; the login page shows auth.errors.blocked. */
const BLOCKED_SIGN_IN_REDIRECT = "/login?error=AccessDenied&code=blocked";

/**
 * Copies the current profile fields from the database into the token; null
 * signs the user out (deleted or blocked account).
 */
async function refreshToken(token: JWT, uid: number): Promise<JWT | null> {
  const user = await prisma.user.findUnique({
    where: { id: uid },
    select: { id: true, name: true, email: true, image: true, phone: true, role: true, preferredLocale: true, isBlocked: true },
  });
  if (!user || user.isBlocked) return null;
  return {
    ...token,
    sub: String(user.id),
    uid: user.id,
    name: user.name,
    email: user.email,
    picture: user.image,
    phone: user.phone,
    role: user.role,
    preferredLocale: user.preferredLocale ? fromDbLocale(user.preferredLocale) : null,
    refreshedAt: Date.now(),
  };
}

/**
 * The token, reloaded from the database when its copy is older than
 * TOKEN_REFRESH_INTERVAL_MS. A database error keeps the old token: Auth.js
 * would otherwise treat the error as a broken session and sign the user out.
 */
async function refreshStaleToken(token: JWT): Promise<JWT | null> {
  const uid = token.uid;
  if (typeof uid !== "number") return token;
  const refreshedAt = typeof token.refreshedAt === "number" ? token.refreshedAt : 0;
  if (Date.now() - refreshedAt < TOKEN_REFRESH_INTERVAL_MS) return token;
  try {
    return await refreshToken(token, uid);
  } catch (error) {
    console.error("[auth] token refresh failed; keeping the current token", error);
    return token;
  }
}

/** Whether the user with this id exists and is blocked. */
async function isBlockedUser(id: number): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id }, select: { isBlocked: true } });
  return user?.isBlocked === true;
}

/** Locale of the visitor from the next-intl cookie (OAuth sign-ups have no locale credential). */
async function localeFromCookie() {
  try {
    const value = (await cookies()).get(LOCALE_COOKIE)?.value;
    return value && isLocaleCode(value) ? value : null;
  } catch {
    return null;
  }
}

export const { handlers, auth, signIn, signOut, unstable_update } = NextAuth({
  ...authConfig,
  adapter: createAuthAdapter(),
  providers: [
    Credentials({
      id: "otp",
      name: "otp",
      credentials: { identifier: {}, code: {}, locale: {} },
      async authorize(credentials, request) {
        const parsed = otpCredentialsSchema.safeParse(credentials);
        const identifier = parsed.success ? parseIdentifier(parsed.data.identifier) : null;
        if (!parsed.success || !identifier) throw new OtpSignInError("invalid_identifier");

        // Auth.js rebuilds the request with the original headers (also for the server-side signIn()).
        const ip = ipFromHeaders(request.headers);
        const result = await verifyOtp({ identifier: identifier.value, code: parsed.data.code, ip });
        if (!result.ok) throw new OtpSignInError(result.error);

        const locale = parsed.data.locale && isLocaleCode(parsed.data.locale) ? parsed.data.locale : DEFAULT_LOCALE;
        try {
          const user = await resolveOtpUser(identifier, locale);
          // Checked after the code: only the owner of the address learns that the account is blocked.
          if (user.isBlocked) throw new OtpSignInError("blocked");
          return { id: String(user.id), name: user.name, email: user.email, image: user.image };
        } catch (error) {
          // The address only matches another account up to accents / width: never sign in to it.
          if (error instanceof OtpIdentifierConflictError) throw new OtpSignInError("invalid_identifier");
          throw error;
        }
      },
    }),
    ...(googleAuthEnabled()
      ? [
          Google({
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
            // Google only returns verified addresses (checked again in signIn below).
            allowDangerousEmailAccountLinking: true,
          }),
        ]
      : []),
  ],
  callbacks: {
    ...authConfig.callbacks,

    /**
     * Google may join an existing account only when Google vouches for the
     * address AND that account proved the same address with a one-time code.
     * Without the second check, someone who typed a victim's address into
     * their own profile would receive the victim's Google sign-ins.
     * Addresses are compared byte-exactly (lookupUserByEmail): an account
     * whose email equals Google's only up to accents or width is denied.
     * Blocked accounts are refused (redirect to /login?error=AccessDenied&code=blocked).
     */
    async signIn({ account, profile }) {
      if (account?.provider !== "google") return true;
      const email = profile?.email ? normalizeEmail(profile.email) : null;
      if (profile?.email_verified !== true || !email) return false;

      const linked = await prisma.account.findUnique({
        where: { provider_providerAccountId: { provider: account.provider, providerAccountId: account.providerAccountId } },
        select: { userId: true },
      });
      if (linked) return (await isBlockedUser(linked.userId)) ? BLOCKED_SIGN_IN_REDIRECT : true;
      const existing = await lookupUserByEmail(email);
      if (existing.status === "conflict") return false;
      if (existing.status === "match" && existing.user.isBlocked) return BLOCKED_SIGN_IN_REDIRECT;
      return existing.status === "none" || existing.user.emailVerified !== null;
    },

    async jwt({ token, user, trigger }) {
      if (user) {
        // Sign-in / sign-up: user.id is the string form of User.id. A blocked account gets no session.
        const uid = toUserId(user.id);
        return uid === null ? null : refreshToken(token, uid);
      }
      if (trigger === "update") {
        // Never trust the client payload of update(); reload from the database.
        return typeof token.uid === "number" ? refreshToken(token, token.uid) : null;
      }
      // Periodic reload so role changes reach the middleware and blocked users lose the session.
      return refreshStaleToken(token);
    },
  },
  events: {
    /** OAuth sign-ups (and, quirk of Auth.js, OAuth email links) — keep the language the visitor browsed in. */
    async createUser({ user }) {
      const id = toUserId(user.id);
      if (id === null) return;
      const locale = await localeFromCookie();
      await prisma.user.updateMany({
        where: { id, preferredLocale: null },
        data: { preferredLocale: toDbLocale(locale ?? DEFAULT_LOCALE) },
      });
    },

    /**
     * A Google sign-in proves the Google address (signIn above requires
     * email_verified), so mark the user's email verified when it is that address.
     */
    async linkAccount({ user, account, profile }) {
      const id = toUserId(user.id);
      const email = profile.email ? normalizeEmail(profile.email) : null;
      if (id === null || account.provider !== "google" || !email) return;
      // Byte-exact: the collation would also match a look-alike stored address.
      const current = await prisma.user.findUnique({ where: { id }, select: { email: true, emailVerified: true } });
      if (!current || current.email !== email || current.emailVerified !== null) return;
      await prisma.user.updateMany({ where: { id, emailVerified: null }, data: { emailVerified: new Date() } });
    },
  },
});
