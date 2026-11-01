/**
 * Account data (server-side only): the profile and the user's own reviews.
 *
 *   getProfile(userId)                              → ProfileDto | null
 *   phoneSignInAvailable()                          → whether phone codes reach their owner (SMS or non-production)
 *   updateProfile(userId, update)                   → name / email language; may only CLEAR email or phone
 *   checkContactAvailability(userId, kind, value)   → "available" | "unchanged" | "taken" | "not_found"
 *   takeContactChangeSlot(userId)                   → per-user throttle for contact-change requests
 *   setVerifiedContact(userId, kind, value)         → stores an email / phone whose code was just verified
 *   getUserReviews(userId, locale)                  → UserReviewDto[] (newest first, pending ones included)
 *
 * SECURITY: an email or phone number is a sign-in identifier (one-time codes,
 * Google linking). It may only be stored after its owner proved control of it
 * with a code (src/actions/contact-change.ts → setVerifiedContact). Writing an
 * unverified value would let someone attach a victim's address to their own
 * account (account confusion / takeover through later OTP or Google sign-ins),
 * so `updateProfile` rejects new values with `verification_required`.
 *
 * `updateProfile` takes the OUTPUT of `profileInputSchema`
 * (src/lib/validation/profile.ts); validate untrusted input there first.
 */
import { Prisma, type UserRole } from "@prisma/client";
import type { LocaleCode } from "@/config/site";
import { isProduction, smsEnabled } from "@/lib/env";
import { fromDbLocale, pickTranslation, toDbLocale, translationFilter } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import { keepsSignInIdentifier, type ContactKind, type ProfileUpdate } from "@/lib/validation/profile";

export interface ProfileDto {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  image: string | null;
  role: UserRole;
  /** Language for emails and notifications; null = use the order's locale. */
  preferredLocale: LocaleCode | null;
  emailVerified: boolean;
  phoneVerified: boolean;
  /** OAuth providers linked to the account, e.g. ["google"]. */
  linkedProviders: string[];
  /** ISO date string. */
  createdAt: string;
}

/**
 * - `verification_required`: the update tried to SET a new email / phone (use the contact-change flow).
 * - `identifier_required`: clearing would leave no VERIFIED email or phone to sign in with
 *   (a phone number does not count while phone codes are not delivered, see phoneSignInAvailable).
 */
export type UpdateProfileError = "not_found" | "identifier_required" | "verification_required";

export type UpdateProfileResult = { ok: true; profile: ProfileDto } | { ok: false; error: UpdateProfileError };

export type ContactAvailability = "available" | "unchanged" | "taken" | "not_found";

export type SetVerifiedContactResult =
  | { ok: true; profile: ProfileDto }
  | { ok: false; error: "not_found" | "unchanged" | "taken" };

export interface UserReviewDto {
  id: number;
  productId: number;
  /** Product name in the viewer's locale (English fallback), without the brand. */
  productName: string;
  /** Brand name in the viewer's locale; null for unbranded products. */
  brandName: string | null;
  /** Current product slug in the viewer's locale (link to /p/{slug}); null if the product has no translation. */
  productSlug: string | null;
  /** False when the product was deactivated (do not link to it). */
  productActive: boolean;
  /** First product image. */
  imageUrl: string | null;
  rating: number;
  text: string | null;
  photos: string[];
  /** Language the review was written in (use as `lang` on the text). */
  locale: LocaleCode;
  /** False while the review waits for moderation, and when staff hid it. */
  isApproved: boolean;
  /** True when staff moderated the review and did not publish it (not approved, moderatedAt set). */
  isHidden: boolean;
  /** ISO date string. */
  createdAt: string;
}

const PROFILE_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  image: true,
  role: true,
  preferredLocale: true,
  emailVerified: true,
  phoneVerified: true,
  createdAt: true,
  accounts: { select: { provider: true } },
} satisfies Prisma.UserSelect;

type ProfileRow = Prisma.UserGetPayload<{ select: typeof PROFILE_SELECT }>;

function toProfile(row: ProfileRow): ProfileDto {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    image: row.image,
    role: row.role,
    preferredLocale: row.preferredLocale ? fromDbLocale(row.preferredLocale) : null,
    emailVerified: row.emailVerified !== null,
    phoneVerified: row.phoneVerified !== null,
    linkedProviders: [...new Set(row.accounts.map((account) => account.provider))].sort(),
    createdAt: row.createdAt.toISOString(),
  };
}

/** The user's profile, or null when the account does not exist. */
export async function getProfile(userId: number): Promise<ProfileDto | null> {
  const row = await prisma.user.findUnique({ where: { id: userId }, select: PROFILE_SELECT });
  return row ? toProfile(row) : null;
}

/**
 * True when one-time codes for phone numbers reach their owner: an SMS
 * provider is configured (SMS_PROVIDER), or the app does not run in
 * production (the console sender shows the code to the developer). In
 * production without SMS the codes only go to the server log, so a phone
 * number is not a usable sign-in identifier there: the email cannot be
 * removed in favour of it, and phone numbers cannot be added or verified.
 */
export function phoneSignInAvailable(): boolean {
  return smsEnabled() || !isProduction();
}

/** Which unique column a P2002 error is about ("User_email_key" on MySQL, ["email"] elsewhere). */
function uniqueViolation(error: unknown): "email" | "phone" | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return null;
  const target = error.meta?.target;
  const text = Array.isArray(target) ? target.join(",") : typeof target === "string" ? target : "";
  if (text.includes("email")) return "email";
  if (text.includes("phone")) return "phone";
  return null;
}

/** Emails are stored lower-cased and phones in E.164, so equality is exact after normalisation; case is ignored defensively. */
const sameIdentifier = (a: string | null, b: string | null): boolean => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

/** Locks the user row for the rest of the transaction; false when the user does not exist. */
async function lockUser(tx: Prisma.TransactionClient, userId: number): Promise<boolean> {
  const locked = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
  return locked.length > 0;
}

const CONTACT_SELECT = { email: true, phone: true, emailVerified: true, phoneVerified: true } satisfies Prisma.UserSelect;

/**
 * Applies a validated profile update. `undefined` fields stay as they are,
 * `null` clears them.
 *  - name and preferredLocale are written as given;
 *  - email / phone can only be CLEARED here. A different non-empty value fails
 *    with `verification_required` (see the file header); the same value is a no-op;
 *  - clearing one identifier requires the OTHER one to remain and be verified,
 *    otherwise `identifier_required` (the user must keep a way to sign in). A
 *    phone number only counts while phone codes are delivered
 *    (`options.phoneSignIn`, default `phoneSignInAvailable()`), so in
 *    production without SMS the email cannot be removed (see keepsSignInIdentifier).
 * The user row is locked so two concurrent updates cannot each remove one identifier.
 */
export async function updateProfile(
  userId: number,
  update: ProfileUpdate,
  options: { phoneSignIn?: boolean } = {},
): Promise<UpdateProfileResult> {
  const phoneSignIn = options.phoneSignIn ?? phoneSignInAvailable();
  try {
    return await prisma.$transaction(async (tx): Promise<UpdateProfileResult> => {
      if (!(await lockUser(tx, userId))) return { ok: false, error: "not_found" };
      const current = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: CONTACT_SELECT });

      const changesEmail = update.email !== undefined && !sameIdentifier(update.email, current.email);
      const changesPhone = update.phone !== undefined && !sameIdentifier(update.phone, current.phone);
      // A new (non-empty) value must be proven with a one-time code first.
      if ((changesEmail && update.email) || (changesPhone && update.phone)) return { ok: false, error: "verification_required" };

      const clearEmail = changesEmail && current.email !== null;
      const clearPhone = changesPhone && current.phone !== null;
      if (clearEmail || clearPhone) {
        const contacts = {
          email: current.email,
          emailVerified: current.emailVerified !== null,
          phone: current.phone,
          phoneVerified: current.phoneVerified !== null,
        };
        if (!keepsSignInIdentifier(contacts, { email: clearEmail, phone: clearPhone }, phoneSignIn)) {
          return { ok: false, error: "identifier_required" };
        }
      }

      const data: Prisma.UserUpdateInput = {};
      if (update.name !== undefined) data.name = update.name;
      if (update.preferredLocale !== undefined) {
        data.preferredLocale = update.preferredLocale ? toDbLocale(update.preferredLocale) : null;
      }
      if (clearEmail) {
        data.email = null;
        data.emailVerified = null;
      }
      if (clearPhone) {
        data.phone = null;
        data.phoneVerified = null;
      }

      const row =
        Object.keys(data).length > 0
          ? await tx.user.update({ where: { id: userId }, data, select: PROFILE_SELECT })
          : await tx.user.findUniqueOrThrow({ where: { id: userId }, select: PROFILE_SELECT });
      return { ok: true, profile: toProfile(row) };
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return { ok: false, error: "not_found" };
    throw error;
  }
}

const contactWhere = (kind: ContactKind, value: string): Prisma.UserWhereInput =>
  kind === "email" ? { email: value } : { phone: value };

/**
 * Whether `value` (normalised, see `normalizeContact`) can become the user's
 * email / phone:
 *  - `unchanged`: it already is, and it is verified (an UNVERIFIED current value
 *    is `available`, so the user can verify it with a code);
 *  - `taken`: another account uses it.
 * Callers must not reveal `taken` to anyone without a rate limit (it tells
 * whether an address has an account); see takeContactChangeSlot.
 */
export async function checkContactAvailability(userId: number, kind: ContactKind, value: string): Promise<ContactAvailability> {
  const current = await prisma.user.findUnique({ where: { id: userId }, select: CONTACT_SELECT });
  if (!current) return "not_found";
  const stored = kind === "email" ? current.email : current.phone;
  const verified = kind === "email" ? current.emailVerified : current.phoneVerified;
  if (stored !== null && sameIdentifier(stored, value) && verified !== null) return "unchanged";
  const owner = await prisma.user.findFirst({ where: { ...contactWhere(kind, value), id: { not: userId } }, select: { id: true } });
  return owner ? "taken" : "available";
}

/**
 * Stores an email / phone whose one-time code the user has JUST verified and
 * marks it verified at `verifiedAt`. Re-checks availability under a row lock;
 * a concurrent claim by another account surfaces as P2002 and maps to `taken`.
 * Only call this after `verifyOtp` succeeded for exactly this value.
 */
export async function setVerifiedContact(
  userId: number,
  kind: ContactKind,
  value: string,
  verifiedAt: Date = new Date(),
): Promise<SetVerifiedContactResult> {
  try {
    return await prisma.$transaction(async (tx): Promise<SetVerifiedContactResult> => {
      if (!(await lockUser(tx, userId))) return { ok: false, error: "not_found" };
      const current = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: CONTACT_SELECT });
      const stored = kind === "email" ? current.email : current.phone;
      const verified = kind === "email" ? current.emailVerified : current.phoneVerified;
      if (stored !== null && sameIdentifier(stored, value) && verified !== null) return { ok: false, error: "unchanged" };

      const owner = await tx.user.findFirst({ where: { ...contactWhere(kind, value), id: { not: userId } }, select: { id: true } });
      if (owner) return { ok: false, error: "taken" };

      const data: Prisma.UserUpdateInput =
        kind === "email" ? { email: value, emailVerified: verifiedAt } : { phone: value, phoneVerified: verifiedAt };
      const row = await tx.user.update({ where: { id: userId }, data, select: PROFILE_SELECT });
      return { ok: true, profile: toProfile(row) };
    });
  } catch (error) {
    if (uniqueViolation(error) === kind) return { ok: false, error: "taken" };
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return { ok: false, error: "not_found" };
    throw error;
  }
}

/** Contact-change requests allowed per user and window (each one may reveal `taken`). */
export const CONTACT_CHANGE_MAX_REQUESTS = 10;
export const CONTACT_CHANGE_WINDOW_SEC = 15 * 60;

/**
 * Per-user fixed window, in memory (per process, like src/lib/rate-limit.ts;
 * move to Redis with the other limiters when running several instances). The
 * OTP limits per identifier / IP (src/lib/auth/otp.ts) still apply on top.
 */
const contactChangeWindows = new Map<number, { count: number; resetAt: number }>();

/** Spends one contact-change request for `userId`; when the window is used up, says how long to wait. */
export function takeContactChangeSlot(userId: number, now: number = Date.now()): { ok: true } | { ok: false; retryAfterSec: number } {
  if (contactChangeWindows.size > 10_000) {
    for (const [key, window] of contactChangeWindows) if (window.resetAt <= now) contactChangeWindows.delete(key);
  }
  const window = contactChangeWindows.get(userId);
  if (!window || window.resetAt <= now) {
    contactChangeWindows.set(userId, { count: 1, resetAt: now + CONTACT_CHANGE_WINDOW_SEC * 1000 });
    return { ok: true };
  }
  if (window.count >= CONTACT_CHANGE_MAX_REQUESTS) {
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((window.resetAt - now) / 1000)) };
  }
  window.count += 1;
  return { ok: true };
}

function photosOf(value: Prisma.JsonValue | null): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/**
 * The user's reviews, newest first, including ones still waiting for
 * moderation (`isApproved: false`) and ones staff hid (`isHidden: true`). Product and brand names come back
 * separately in the viewer's locale (English fallback) so the UI can render
 * "**Brand** / Name".
 */
export async function getUserReviews(userId: number, locale: LocaleCode, options: { limit?: number } = {}): Promise<UserReviewDto[]> {
  const limit = Math.min(Math.max(1, Math.floor(options.limit ?? 100)), 200);
  const rows = await prisma.review.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    select: {
      id: true,
      productId: true,
      rating: true,
      text: true,
      photos: true,
      locale: true,
      isApproved: true,
      moderatedAt: true,
      createdAt: true,
      product: {
        select: {
          isActive: true,
          translations: { where: translationFilter(locale), select: { locale: true, name: true, slug: true } },
          brand: { select: { translations: { where: translationFilter(locale), select: { locale: true, name: true } } } },
          images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true } },
        },
      },
    },
  });
  return rows.map((row) => {
    const product = pickTranslation(row.product.translations, locale);
    const brand = row.product.brand ? pickTranslation(row.product.brand.translations, locale) : undefined;
    return {
      id: row.id,
      productId: row.productId,
      productName: product?.name ?? "",
      brandName: brand?.name ?? null,
      productSlug: product?.slug ?? null,
      productActive: row.product.isActive,
      imageUrl: row.product.images[0]?.url ?? null,
      rating: row.rating,
      text: row.text,
      photos: photosOf(row.photos),
      locale: fromDbLocale(row.locale),
      isApproved: row.isApproved,
      isHidden: !row.isApproved && row.moderatedAt !== null,
      createdAt: row.createdAt.toISOString(),
    };
  });
}
