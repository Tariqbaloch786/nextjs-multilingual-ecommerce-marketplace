/**
 * Auth.js database adapter for this schema (server only).
 *
 * Wraps `@auth/prisma-adapter` because our ids are `Int` while Auth.js passes
 * string ids around: every method that receives a user id coerces it to a
 * number, every user/session handed back to Auth.js carries `String(id)`, and
 * `createUser` never forwards the provider's own id (Google's `sub`). Sessions
 * are JWTs, so in practice only the OAuth methods run (`getUser`,
 * `getUserByEmail`, `getUserByAccount`, `createUser`, `linkAccount`); the
 * database-session methods are implemented for completeness.
 *
 * Emails are normalised with src/lib/identifier.ts so a Google sign-in finds
 * the user that signed in with a one-time code to the same address, and they
 * are matched byte-exactly: User.email uses utf8mb4_unicode_ci, which treats
 * "admin@exämple.com" and "admin@example.com" as equal, so every lookup goes
 * through lookupUserByEmail(), which re-checks the row in JS and reports a
 * look-alike as a conflict instead of a match. Addresses that do not
 * normalise (non-ASCII, see identifier.ts) are never looked up or created.
 *
 * OAuth access / refresh / id tokens are deliberately not persisted: the store
 * never calls provider APIs, and stored tokens would only be a liability.
 */
import { PrismaAdapter } from "@auth/prisma-adapter";
import type { Session as DbSession, User as DbUser } from "@prisma/client";
import type { Adapter, AdapterSession, AdapterUser } from "next-auth/adapters";
import { fromDbLocale } from "@/lib/i18n-db";
import { normalizeEmail } from "@/lib/identifier";
import { prisma } from "@/lib/prisma";

const MAX_IMAGE_URL_LENGTH = 512; // User.image is VARCHAR(512)

/** Auth.js id → `User.id`; null when it is not a positive integer. */
export function toUserId(id: string | number | null | undefined): number | null {
  const value = typeof id === "number" ? id : typeof id === "string" && /^\d+$/.test(id) ? Number(id) : NaN;
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function requireUserId(id: string | number | null | undefined): number {
  const value = toUserId(id);
  if (value === null) throw new Error("Auth adapter: invalid user id");
  return value;
}

/** Normalised email for storing; throws for addresses that do not normalise (never stored, see identifier.ts). */
function requireEmailKey(email: string): string {
  const key = normalizeEmail(email);
  if (key === null) throw new Error("Auth adapter: unsupported email address");
  return key;
}

export type EmailUserLookup =
  | { status: "none" }
  | { status: "match"; user: DbUser }
  /** A user exists whose email equals the address only under the collation (accents, width, "ß"/"ss"). */
  | { status: "conflict" };

/**
 * The user whose email is exactly the normalised `email`. `none` also covers
 * addresses that do not normalise; `conflict` means a different-looking
 * address occupies the unique slot, so the caller must deny, not sign in.
 */
export async function lookupUserByEmail(email: string): Promise<EmailUserLookup> {
  const key = normalizeEmail(email);
  if (key === null) return { status: "none" };
  const user = await prisma.user.findUnique({ where: { email: key } });
  if (!user) return { status: "none" };
  return user.email === key ? { status: "match", user } : { status: "conflict" };
}

function imageUrl(image: string | null | undefined): string | null {
  return image && image.length <= MAX_IMAGE_URL_LENGTH ? image : null;
}

function toAdapterUser(user: DbUser): AdapterUser {
  return {
    id: String(user.id),
    // AdapterUser.email is typed as a string; phone-only users have none. The jwt
    // callback re-reads the profile from the database, so "" never reaches a session.
    email: user.email ?? "",
    emailVerified: user.emailVerified,
    name: user.name,
    image: user.image,
    phone: user.phone,
    role: user.role,
    preferredLocale: user.preferredLocale ? fromDbLocale(user.preferredLocale) : null,
  };
}

function toAdapterSession(session: DbSession): AdapterSession {
  return { sessionToken: session.sessionToken, userId: String(session.userId), expires: session.expires };
}

const optionalString = (value: unknown): string | null => (typeof value === "string" ? value : null);
const optionalInt = (value: unknown): number | null =>
  typeof value === "number" && Number.isSafeInteger(value) ? value : null;

/** The adapter passed to NextAuth in src/auth.ts. */
export function createAuthAdapter(): Adapter {
  const base = PrismaAdapter(prisma);

  return {
    async createUser(user) {
      const created = await prisma.user.create({
        data: {
          email: requireEmailKey(user.email),
          emailVerified: user.emailVerified ?? null,
          name: user.name ?? null,
          image: imageUrl(user.image),
        },
      });
      return toAdapterUser(created);
    },

    async getUser(id) {
      const userId = toUserId(id);
      if (userId === null) return null;
      const user = await prisma.user.findUnique({ where: { id: userId } });
      return user ? toAdapterUser(user) : null;
    },

    async getUserByEmail(email) {
      // A look-alike is "not found"; the signIn callback in src/auth.ts denies that case first.
      const found = await lookupUserByEmail(email);
      return found.status === "match" ? toAdapterUser(found.user) : null;
    },

    async getUserByAccount({ provider, providerAccountId }) {
      const account = await prisma.account.findUnique({
        where: { provider_providerAccountId: { provider, providerAccountId } },
        select: { user: true },
      });
      return account ? toAdapterUser(account.user) : null;
    },

    async updateUser({ id, name, email, emailVerified, image }) {
      const user = await prisma.user.update({
        where: { id: requireUserId(id) },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(email !== undefined ? { email: requireEmailKey(email) } : {}),
          ...(emailVerified !== undefined ? { emailVerified } : {}),
          ...(image !== undefined ? { image: imageUrl(image) } : {}),
        },
      });
      return toAdapterUser(user);
    },

    async deleteUser(id) {
      await prisma.user.deleteMany({ where: { id: requireUserId(id) } });
    },

    async linkAccount(account) {
      await prisma.account.create({
        data: {
          userId: requireUserId(account.userId),
          type: account.type,
          provider: account.provider,
          providerAccountId: account.providerAccountId,
          expires_at: optionalInt(account.expires_at),
          token_type: optionalString(account.token_type),
          scope: optionalString(account.scope),
          session_state: optionalString(account.session_state),
        },
      });
    },

    async unlinkAccount({ provider, providerAccountId }) {
      await prisma.account.deleteMany({ where: { provider, providerAccountId } });
    },

    async createSession({ sessionToken, userId, expires }) {
      const session = await prisma.session.create({ data: { sessionToken, userId: requireUserId(userId), expires } });
      return toAdapterSession(session);
    },

    async getSessionAndUser(sessionToken) {
      const row = await prisma.session.findUnique({ where: { sessionToken }, include: { user: true } });
      if (!row) return null;
      const { user, ...session } = row;
      return { session: toAdapterSession(session), user: toAdapterUser(user) };
    },

    async updateSession({ sessionToken, userId, expires }) {
      const updated = await prisma.session.updateMany({
        where: { sessionToken },
        data: {
          ...(expires !== undefined ? { expires } : {}),
          ...(userId !== undefined ? { userId: requireUserId(userId) } : {}),
        },
      });
      if (updated.count === 0) return null;
      const session = await prisma.session.findUnique({ where: { sessionToken } });
      return session ? toAdapterSession(session) : null;
    },

    async deleteSession(sessionToken) {
      await prisma.session.deleteMany({ where: { sessionToken } });
    },

    // Verification tokens have no user ids: the stock implementation fits as is.
    createVerificationToken: base.createVerificationToken,
    useVerificationToken: base.useVerificationToken,
  };
}
