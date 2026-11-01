/**
 * Edge-safe part of the Auth.js configuration.
 *
 * `src/middleware.ts` runs on the edge runtime and only needs to decode the
 * session JWT, so this file must not import Prisma, `src/lib/i18n-db.ts`,
 * `node:crypto` or anything else that is Node-only. Values imported here are
 * limited to `next-auth` itself.
 *
 * `src/auth.ts` spreads this config and adds the database adapter, the
 * providers and the DB-backed `jwt` callback.
 */
import { CredentialsSignin, type NextAuthConfig } from "next-auth";

/**
 * Constant fallback secret so `npm run dev` works without configuration.
 * Never used when NODE_ENV is "production": there AUTH_SECRET is required and
 * Auth.js fails closed (MissingSecret) when it is missing.
 */
const DEV_ONLY_AUTH_SECRET = "dev-only-insecure-auth-secret--set-AUTH_SECRET-in-production";

/**
 * The secret that signs session JWTs and one-time-code hashes:
 * `AUTH_SECRET`, or the constant dev fallback outside production.
 * Read at call time so scripts can switch NODE_ENV.
 */
export function resolveAuthSecret(): string | undefined {
  const fromEnv = process.env.AUTH_SECRET;
  if (fromEnv) return fromEnv;
  return process.env.NODE_ENV === "production" ? undefined : DEV_ONLY_AUTH_SECRET;
}

/** Session lifetime: 30 days, re-issued at most once a day while the user is active. */
export const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;
const SESSION_UPDATE_AGE_SEC = 24 * 60 * 60;

export const authConfig = {
  // Required by the Credentials provider; also keeps the middleware free of DB lookups.
  session: { strategy: "jwt", maxAge: SESSION_MAX_AGE_SEC, updateAge: SESSION_UPDATE_AGE_SEC },
  secret: resolveAuthSecret(),
  trustHost: true,
  // Un-prefixed on purpose: the next-intl middleware redirects /login?… to /{locale}/login?…
  pages: { signIn: "/login", error: "/login" },
  // Providers live in src/auth.ts (Node runtime); the middleware only reads sessions.
  providers: [],
  callbacks: {
    /** Edge-safe pass-through; src/auth.ts replaces it with the DB-backed version. */
    jwt({ token }) {
      return token;
    },
    /** Exposes the fields stored by the jwt callback (see src/types/next-auth.d.ts). */
    session({ session, token }) {
      const uid = typeof token.uid === "number" && Number.isInteger(token.uid) && token.uid > 0 ? token.uid : null;
      // `user: undefined` matters: next-auth falls back to the raw token when the key is missing.
      if (uid === null) return { expires: session.expires, user: undefined };
      return {
        expires: session.expires,
        user: {
          id: String(uid),
          name: token.name ?? null,
          email: token.email ?? null,
          image: token.picture ?? null,
          phone: token.phone ?? null,
          role: token.role ?? "CUSTOMER",
          preferredLocale: token.preferredLocale ?? null,
        },
      };
    },
  },
  logger: {
    // A rejected one-time code is an expected outcome, not a server error: log one line, no stack.
    error(error) {
      if (error instanceof CredentialsSignin) {
        console.warn(`[auth] sign-in rejected: ${error.code}`);
        return;
      }
      console.error("[auth]", error);
    },
  },
} satisfies NextAuthConfig;
