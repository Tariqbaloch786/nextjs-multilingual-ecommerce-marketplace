/**
 * Auth.js type augmentation for this store.
 *
 * The jwt callback (src/auth.ts) stores the numeric user id and a few profile
 * fields in the token; the session callback (src/auth.config.ts) exposes them
 * as `session.user`. Server code should still prefer `getSessionUser()` from
 * src/lib/auth/session.ts, which re-reads the user from the database.
 *
 * "next-auth" and "next-auth/jwt" re-export the @auth/core interfaces, so the
 * augmentation is declared on those module names (@auth/core is not hoisted to
 * the top-level node_modules and cannot be referenced directly).
 */
import type { UserRole } from "@prisma/client";
import type { DefaultSession } from "next-auth";
import type { LocaleCode } from "@/config/site";

declare module "next-auth" {
  interface Session {
    user: {
      /** String form of the numeric `User.id` (Auth.js ids are strings). */
      id: string;
      role: UserRole;
      phone: string | null;
      preferredLocale: LocaleCode | null;
    } & DefaultSession["user"];
  }

  /** Users returned by `authorize()` and the adapter; extra fields are optional there. */
  interface User {
    role?: UserRole;
    phone?: string | null;
    preferredLocale?: LocaleCode | null;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    /** Numeric `User.id`; `sub` holds the same value as a string. */
    uid?: number;
    role?: UserRole;
    phone?: string | null;
    preferredLocale?: LocaleCode | null;
  }
}
