/**
 * The one way server code learns who is signed in. Reads the Auth.js session
 * (JWT) and re-loads the user from the database, so role and profile changes
 * apply immediately and deleted or blocked users are treated as signed out.
 *
 *   getSessionUser()      → SessionUser | null   (pages, optional auth)
 *   requireSessionUser()  → SessionUser          (server actions; throws AuthRequiredError)
 *   requirePageUser(l, p) → SessionUser          (pages; redirects to /{l}/login?next=p)
 *
 * Staff pages and actions use the role-aware guards of src/lib/admin/access.ts,
 * which build on getSessionUser().
 */
import type { UserRole } from "@prisma/client";
import { cache } from "react";
import { auth } from "@/auth";
import type { LocaleCode } from "@/config/site";
import { redirect } from "@/i18n/navigation";
import { fromDbLocale } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";

export interface SessionUser {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  image: string | null;
  role: UserRole;
  preferredLocale: LocaleCode | null;
  /** For role SELLER: the storefront seller the account manages (null = not linked yet). */
  sellerId: number | null;
}

export class AuthRequiredError extends Error {
  constructor() {
    super("AUTH_REQUIRED");
    this.name = "AuthRequiredError";
  }
}

/**
 * The active (existing, not blocked) user with this id, or null. getSessionUser
 * uses it after reading the session; tests and scripts may call it directly.
 */
export async function loadSessionUser(id: number): Promise<SessionUser | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      image: true,
      role: true,
      preferredLocale: true,
      sellerId: true,
      isBlocked: true,
    },
  });
  // A blocked account keeps its (old) JWT until it expires; it must not count as signed in.
  if (!user || user.isBlocked) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    image: user.image,
    role: user.role,
    preferredLocale: user.preferredLocale ? fromDbLocale(user.preferredLocale) : null,
    sellerId: user.sellerId,
  };
}

/** Cached per request: several components may ask during one render. */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth();
  const id = Number(session?.user?.id);
  if (!Number.isInteger(id) || id <= 0) return null;
  return loadSessionUser(id);
});

export async function requireSessionUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new AuthRequiredError();
  return user;
}

/** For server components under protected routes (defence in depth behind the middleware). */
export async function requirePageUser(locale: LocaleCode, nextPath: string): Promise<SessionUser> {
  const user = await getSessionUser();
  if (user) return user;
  return redirect({ href: `/login?next=${encodeURIComponent(nextPath)}`, locale });
}
