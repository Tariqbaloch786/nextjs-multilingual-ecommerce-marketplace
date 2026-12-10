/**
 * One-time sign-in codes (server only).
 *
 *   issueOtp({ identifier, ip })            → a fresh 6-digit code, or rate_limited + retryAfterSec
 *   verifyOtp({ identifier, code, ip? })    → ok, or invalid_code | expired | too_many_attempts
 *   resolveOtpUser(identifier, locale)      → the user for a verified identifier (created on first sign-in)
 *
 * Storage: the code itself is never stored. `codeHash = HMAC-SHA256(secret,
 * salt + code)` (hex) with a random 16-byte hex salt per code, where secret is
 * the Auth.js secret. Codes expire after 5 minutes, allow 5 attempts, and only
 * the newest code of an identifier is valid (issuing one invalidates the
 * older unconsumed ones). A successful check consumes the code.
 *
 * Exact identifiers: OtpCode.identifier and User.email / User.phone use the
 * collation utf8mb4_unicode_ci, which folds case, accents and width
 * ("álice" = "alice" = "ａlice", "straße" = "strasse") and ignores trailing
 * spaces. Every lookup here therefore compares byte-exactly: OtpCode rows
 * through raw SQL with `CAST(identifier AS BINARY)`, users by re-checking the
 * fetched row in JS (a mismatch is a conflict, never a sign-in). Callers must
 * pass identifiers in the normal form of src/lib/identifier.ts (ASCII only);
 * issueOtp refuses anything else.
 *
 * Rate limits:
 *  - issuing, from the OtpCode rows themselves: per identifier at least 60 s
 *    between requests and at most 5 per hour; per IP at most 20 per hour; per
 *    identifier no new code once OTP_MAX_FAILED_PER_IDENTIFIER wrong codes
 *    were entered within OTP_FAILED_WINDOW_SEC (summed over all its codes, so
 *    an attacker cannot get 25 fresh guesses every hour forever). A post-insert
 *    re-check makes concurrent requests safe: of two racing requests only the
 *    one inserted first survives.
 *  - verifying, per client IP (IPv6 by /64): at most OTP_MAX_FAILED_PER_IP
 *    wrong codes per OTP_IP_FAILED_WINDOW_SEC across all identifiers; after
 *    that every check answers too_many_attempts without touching any code,
 *    and issueOtp answers rate_limited for that IP until the window resets.
 *    This counter lives in the rate limiter (src/lib/rate-limit.ts: Redis
 *    when REDIS_URL is set, else process memory): the schema has no place
 *    for failed checks without a code row, and a lost counter (restart,
 *    Redis outage) only means a fresh 15-minute window.
 *  - IPs come from src/lib/request-ip.ts and are null unless
 *    TRUSTED_PROXY_COUNT is configured; with a null IP only the
 *    per-identifier limits apply (no shared bucket that one client could
 *    exhaust for everybody).
 *
 * Status oracle: a caller who does not know the code learns nothing about
 * recent activity. "expired" (code consumed, expired or superseded) and
 * "too_many_attempts" for an already locked code are only returned when the
 * submitted code matches that code; any other wrong code answers
 * "invalid_code", exactly as when no code was ever issued. The one exception
 * is the attempt that locks an active code, which answers too_many_attempts
 * so the user knows to request a new code.
 *
 * Rows older than OTP_FAILED_WINDOW_SEC are purged opportunistically
 * (purgeOldOtpCodes); nothing older affects a limit.
 *
 * Dev bypass: when NODE_ENV === "development", DEV_OTP_BYPASS_CODE signs in
 * the seeded DEMO_IDENTIFIERS without a real code.
 */
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { Prisma, type OtpChannel, type UserRole } from "@prisma/client";
import { resolveAuthSecret } from "@/auth.config";
import { DEMO_IDENTIFIERS, DEV_OTP_BYPASS_CODE } from "@/config/demo-accounts";
import type { LocaleCode } from "@/config/site";
import { isDevelopment } from "@/lib/env";
import { toDbLocale } from "@/lib/i18n-db";
import { isNormalizedIdentifier, type Identifier } from "@/lib/identifier";
import { prisma } from "@/lib/prisma";
import { consumeRateLimit, peekRateLimit, retryAfterSeconds, type RateLimitOptions } from "@/lib/rate-limit";
import { getRequestIp, ipRateLimitKey } from "@/lib/request-ip";

export const OTP_CODE_LENGTH = 6;
export const OTP_TTL_SEC = 5 * 60;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_SEC = 60;
export const OTP_MAX_PER_IDENTIFIER_PER_HOUR = 5;
export const OTP_MAX_PER_IP_PER_HOUR = 20;
/** Wrong codes per identifier (summed over all its codes) within OTP_FAILED_WINDOW_SEC before no new code is issued. */
export const OTP_MAX_FAILED_PER_IDENTIFIER = 15;
export const OTP_FAILED_WINDOW_SEC = 24 * 60 * 60;
/** Wrong codes per client IP (IPv6: per /64), across identifiers, within OTP_IP_FAILED_WINDOW_SEC. */
export const OTP_MAX_FAILED_PER_IP = 20;
export const OTP_IP_FAILED_WINDOW_SEC = 15 * 60;

const HOUR_MS = 60 * 60 * 1000;
const CODE_RE = /^\d{6}$/;
/** Rows must outlive the longest window that counts them (the failed-attempt window). */
const OTP_RETENTION_MS = OTP_FAILED_WINDOW_SEC * 1000;
/** Roughly one request in 50 triggers the purge, so its cost is amortised. */
const PURGE_ONE_IN = 50;

const IP_FAILURE_LIMIT: RateLimitOptions = { limit: OTP_MAX_FAILED_PER_IP, windowMs: OTP_IP_FAILED_WINDOW_SEC * 1000 };
const ipFailureKey = (ipKey: string) => `otp-verify-failed:${ipKey}`;

/** Failure codes of a sign-in attempt; also the `code` of the CredentialsSignin errors in src/auth.ts. */
export type OtpVerifyError = "invalid_code" | "expired" | "too_many_attempts";
/**
 * `blocked`: the code was right but the account is blocked (User.isBlocked). It is
 * only answered after a successful code check, so it reveals nothing to someone
 * who does not control the email / phone.
 */
export type OtpSignInErrorCode = OtpVerifyError | "invalid_identifier" | "blocked";

export type IssueOtpResult =
  | { ok: true; id: number; code: string; expiresAt: Date }
  | { ok: false; error: "rate_limited"; retryAfterSec: number };

export type VerifyOtpResult = { ok: true; bypass: boolean } | { ok: false; error: OtpVerifyError };

/**
 * resolveOtpUser found an account whose stored email / phone only matches the
 * verified identifier under the database collation (accents, width, "ß"/"ss"),
 * not byte for byte. Never sign in to it; src/auth.ts answers invalid_identifier.
 */
export class OtpIdentifierConflictError extends Error {
  constructor() {
    super("The identifier matches an existing account only up to accents, width or case.");
    this.name = "OtpIdentifierConflictError";
  }
}

function otpSecret(): string {
  const secret = resolveAuthSecret();
  if (!secret) throw new Error("AUTH_SECRET is not set; one-time codes cannot be issued or verified.");
  return secret;
}

function hashCode(code: string, salt: string): string {
  return createHmac("sha256", otpSecret()).update(salt + code).digest("hex");
}

/** Constant-time comparison of two hex digests. */
function digestsEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

/** Uniformly random 6-digit code (leading zeros allowed). */
function generateCode(): string {
  return String(randomInt(0, 10 ** OTP_CODE_LENGTH)).padStart(OTP_CODE_LENGTH, "0");
}

/** The pure parts of the scheme, for the unit tests. */
export { digestsEqual as otpDigestsEqual, generateCode as generateOtpCode, hashCode as hashOtpCode };

const toChannel = (identifier: Identifier): OtpChannel => (identifier.kind === "email" ? "EMAIL" : "PHONE");

const secondsUntil = (time: number, now: Date): number => Math.max(1, Math.ceil((time - now.getTime()) / 1000));

/**
 * SQL condition matching OtpCode.identifier byte-exactly. The plain `=` keeps
 * the (identifier, createdAt) index usable; the BINARY comparison removes the
 * collation's case / accent / width folding and trailing-space padding.
 */
const exactIdentifier = (identifier: string): Prisma.Sql =>
  Prisma.sql`identifier = ${identifier} AND CAST(identifier AS BINARY) = CAST(${identifier} AS BINARY)`;

/** Wrong codes on one row: every check spends an attempt, a consumed row had one successful check. */
const failedAttemptsOf = (row: { attempts: number | bigint; consumedAt: Date | null }): number =>
  Math.max(0, Number(row.attempts) - (row.consumedAt !== null ? 1 : 0));

/**
 * Seconds until the identifier's wrong codes within OTP_FAILED_WINDOW_SEC
 * drop below OTP_MAX_FAILED_PER_IDENTIFIER, or null when they already are.
 * Failures are attributed to their code's createdAt (at most OTP_TTL_SEC early).
 */
async function failedAttemptsDelay(identifier: string, now: Date): Promise<number | null> {
  const windowMs = OTP_FAILED_WINDOW_SEC * 1000;
  const rows = await prisma.$queryRaw<{ createdAt: Date; attempts: number | bigint; consumedAt: Date | null }[]>`
    SELECT createdAt, attempts, consumedAt FROM OtpCode
    WHERE ${exactIdentifier(identifier)} AND createdAt > ${new Date(now.getTime() - windowMs)} AND attempts > 0
    ORDER BY createdAt ASC, id ASC`;
  let remaining = rows.reduce((sum, row) => sum + failedAttemptsOf(row), 0);
  if (remaining < OTP_MAX_FAILED_PER_IDENTIFIER) return null;
  for (const row of rows) {
    remaining -= failedAttemptsOf(row);
    if (remaining < OTP_MAX_FAILED_PER_IDENTIFIER) return secondsUntil(row.createdAt.getTime() + windowMs, now);
  }
  return secondsUntil(now.getTime() + windowMs, now);
}

/**
 * Seconds until the next request is allowed, or null when it is allowed now.
 * With `beforeId`, only rows inserted before that id count (post-insert
 * re-check of the counting limits; the failure limits are not re-checked).
 */
async function rateLimitDelay(identifier: string, ipKey: string | null, now: Date, beforeId?: number): Promise<number | null> {
  const since = new Date(now.getTime() - HOUR_MS);
  const idSql = beforeId === undefined ? Prisma.empty : Prisma.sql`AND id < ${beforeId}`;
  const [byIdentifier, byIp, failedDelay] = await Promise.all([
    prisma.$queryRaw<{ createdAt: Date }[]>`
      SELECT createdAt FROM OtpCode
      WHERE ${exactIdentifier(identifier)} AND createdAt > ${since} ${idSql}
      ORDER BY createdAt DESC, id DESC
      LIMIT ${Prisma.raw(String(OTP_MAX_PER_IDENTIFIER_PER_HOUR))}`,
    // IP keys are lower-case ASCII (src/lib/request-ip.ts), which the collation compares exactly.
    ipKey
      ? prisma.otpCode.findMany({
          where: { ip: ipKey, createdAt: { gt: since }, ...(beforeId === undefined ? {} : { id: { lt: beforeId } }) },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: OTP_MAX_PER_IP_PER_HOUR,
          select: { createdAt: true },
        })
      : Promise.resolve([]),
    beforeId === undefined ? failedAttemptsDelay(identifier, now) : Promise.resolve(null),
  ]);

  const delays: number[] = [];
  const latest = byIdentifier[0];
  if (latest && now.getTime() - latest.createdAt.getTime() < OTP_RESEND_COOLDOWN_SEC * 1000) {
    delays.push(Math.min(OTP_RESEND_COOLDOWN_SEC, secondsUntil(latest.createdAt.getTime() + OTP_RESEND_COOLDOWN_SEC * 1000, now)));
  }
  if (byIdentifier.length >= OTP_MAX_PER_IDENTIFIER_PER_HOUR) {
    // The oldest of the last N requests has to leave the one-hour window.
    delays.push(secondsUntil(byIdentifier[OTP_MAX_PER_IDENTIFIER_PER_HOUR - 1].createdAt.getTime() + HOUR_MS, now));
  }
  if (byIp.length >= OTP_MAX_PER_IP_PER_HOUR) {
    delays.push(secondsUntil(byIp[OTP_MAX_PER_IP_PER_HOUR - 1].createdAt.getTime() + HOUR_MS, now));
  }
  if (failedDelay !== null) delays.push(failedDelay);
  if (beforeId === undefined && ipKey) {
    // An IP that keeps entering wrong codes gets no new ones until its window resets.
    const ipFailures = await peekRateLimit(ipFailureKey(ipKey), IP_FAILURE_LIMIT);
    if (!ipFailures.allowed) delays.push(retryAfterSeconds(ipFailures, now.getTime()));
  }
  return delays.length > 0 ? Math.max(...delays) : null;
}

/**
 * Creates a new code for a normalised identifier (see src/lib/identifier.ts)
 * after checking the rate limits, and invalidates the identifier's older
 * unconsumed codes. Returns the plain code for delivery — never log or
 * persist it outside the OTP sender. `ip` is the client IP from
 * src/lib/request-ip.ts (null when unknown); IPv6 is keyed by /64.
 * Throws a TypeError for an identifier that is not in normal form.
 */
export async function issueOtp(input: { identifier: Identifier; ip: string | null; now?: Date }): Promise<IssueOtpResult> {
  if (!isNormalizedIdentifier(input.identifier)) {
    throw new TypeError("issueOtp: the identifier is not in the normal form of src/lib/identifier.ts");
  }
  const now = input.now ?? new Date();
  const identifier = input.identifier.value;
  const ipKey = ipRateLimitKey(input.ip);

  const delay = await rateLimitDelay(identifier, ipKey, now);
  if (delay !== null) return { ok: false, error: "rate_limited", retryAfterSec: delay };

  const code = generateCode();
  const salt = randomBytes(16).toString("hex");
  const expiresAt = new Date(now.getTime() + OTP_TTL_SEC * 1000);
  const row = await prisma.otpCode.create({
    data: {
      identifier,
      channel: toChannel(input.identifier),
      codeHash: hashCode(code, salt),
      salt,
      expiresAt,
      ip: ipKey,
      createdAt: now,
    },
    select: { id: true },
  });

  // A concurrent request may have passed the same check; the later insert loses.
  const raced = await rateLimitDelay(identifier, ipKey, now, row.id);
  if (raced !== null) {
    await prisma.otpCode.deleteMany({ where: { id: row.id } });
    return { ok: false, error: "rate_limited", retryAfterSec: raced };
  }

  // Only the newest code is valid. Older rows stay (expired) because the rate limits count them.
  await prisma.$executeRaw`
    UPDATE OtpCode SET expiresAt = ${now}
    WHERE ${exactIdentifier(identifier)} AND id < ${row.id} AND consumedAt IS NULL AND expiresAt > ${now}`;

  if (randomInt(0, PURGE_ONE_IN) === 0) {
    void purgeOldOtpCodes(now).catch((error: unknown) => console.error("[otp] purge failed", error));
  }

  return { ok: true, id: row.id, code, expiresAt };
}

/**
 * Deletes codes older than the retention period (identifiers and IPs are
 * personal data; nothing older than OTP_FAILED_WINDOW_SEC affects a limit).
 * Called opportunistically by issueOtp; safe to run from a cron job too.
 */
export async function purgeOldOtpCodes(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.otpCode.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - OTP_RETENTION_MS) } } });
  return count;
}

/**
 * Makes an issued code unusable without deleting it (it still counts for the
 * rate limits). Used when delivery fails.
 */
export async function revokeOtp(id: number, now: Date = new Date()): Promise<void> {
  await prisma.otpCode.updateMany({ where: { id, consumedAt: null }, data: { expiresAt: now } });
}

/** The client IP of the current request, or null outside a request (scripts, tests). */
async function currentRequestIp(): Promise<string | null> {
  try {
    return await getRequestIp();
  } catch {
    return null;
  }
}

/**
 * Checks `code` against the newest code issued for a normalised identifier
 * (compared byte-exactly). Every check of a well-formed code against an
 * active code costs one attempt; the fifth wrong code locks the code. On
 * success the code is consumed (it works exactly once).
 *
 * `ip`: the client IP (src/lib/request-ip.ts) for the per-IP failure limit;
 * when omitted it is read from the current request, null disables the limit.
 * See the file header for which answers reveal what.
 */
export async function verifyOtp(input: { identifier: string; code: string; now?: Date; ip?: string | null }): Promise<VerifyOtpResult> {
  const now = input.now ?? new Date();
  const code = input.code.trim();

  if (isDevelopment() && DEMO_IDENTIFIERS.has(input.identifier) && code === DEV_OTP_BYPASS_CODE) {
    return { ok: true, bypass: true };
  }
  // Malformed input can never match; reject it without spending an attempt.
  if (!CODE_RE.test(code)) return { ok: false, error: "invalid_code" };

  const ipKey = ipRateLimitKey(input.ip === undefined ? await currentRequestIp() : input.ip);
  if (ipKey && !(await peekRateLimit(ipFailureKey(ipKey), IP_FAILURE_LIMIT)).allowed) {
    // Same answer for every identifier; no code row is read or spent.
    return { ok: false, error: "too_many_attempts" };
  }
  /** A wrong code: counts against the client IP. */
  const wrong = async (error: OtpVerifyError): Promise<VerifyOtpResult> => {
    if (ipKey) await consumeRateLimit(ipFailureKey(ipKey), IP_FAILURE_LIMIT);
    return { ok: false, error };
  };

  const [latest] = await prisma.$queryRaw<
    { id: number; codeHash: string; salt: string; expiresAt: Date; attempts: number | bigint; consumedAt: Date | null }[]
  >`
    SELECT id, codeHash, salt, expiresAt, attempts, consumedAt FROM OtpCode
    WHERE ${exactIdentifier(input.identifier)}
    ORDER BY createdAt DESC, id DESC
    LIMIT 1`;
  if (!latest) return wrong("invalid_code");
  const id = Number(latest.id);
  const attempts = Number(latest.attempts);
  const matches = () => digestsEqual(hashCode(code, latest.salt), latest.codeHash);

  const dead = latest.consumedAt !== null || latest.expiresAt.getTime() <= now.getTime();
  if (dead || attempts >= OTP_MAX_ATTEMPTS) {
    // Only someone who knows this very code learns that it is used up or locked.
    if (!matches()) return wrong("invalid_code");
    return { ok: false, error: dead ? "expired" : "too_many_attempts" };
  }

  // Spend the attempt before comparing, atomically, so parallel guesses cannot exceed the limit.
  const spent = await prisma.otpCode.updateMany({
    where: { id, consumedAt: null, attempts: { lt: OTP_MAX_ATTEMPTS } },
    data: { attempts: { increment: 1 } },
  });
  if (spent.count === 0) {
    // A parallel check consumed or locked the code in the meantime.
    if (!matches()) return wrong("invalid_code");
    const current = await prisma.otpCode.findUnique({ where: { id }, select: { consumedAt: true } });
    return { ok: false, error: !current || current.consumedAt !== null ? "expired" : "too_many_attempts" };
  }

  if (!matches()) {
    return wrong(attempts + 1 >= OTP_MAX_ATTEMPTS ? "too_many_attempts" : "invalid_code");
  }

  const consumed = await prisma.otpCode.updateMany({
    where: { id, consumedAt: null, expiresAt: { gt: now } },
    data: { consumedAt: now },
  });
  if (consumed.count === 0) return { ok: false, error: "expired" };
  return { ok: true, bypass: false };
}

export interface OtpUser {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  image: string | null;
  role: UserRole;
  /** Blocked accounts must not be signed in to (src/auth.ts answers `blocked`). */
  isBlocked: boolean;
}

const otpUserSelect = { id: true, name: true, email: true, phone: true, image: true, role: true, isBlocked: true } as const;

/** The stored email / phone of `user` for the identifier's kind equals the identifier byte for byte. */
const sameStoredIdentifier = (identifier: Identifier, user: { email: string | null; phone: string | null }): boolean =>
  (identifier.kind === "email" ? user.email : user.phone) === identifier.value;

/**
 * The account for an identifier whose code was just verified: found by its
 * unique email / phone, or created (role CUSTOMER, no name, preferredLocale
 * from the sign-in page). Marks the identifier as verified the first time.
 * The caller must refuse the sign-in when `isBlocked` is true.
 *
 * Throws OtpIdentifierConflictError when the only account found stores a
 * value that equals the identifier just under the database collation (e.g.
 * "straße@…" for "strasse@…"); such an account is never signed in to.
 */
export async function resolveOtpUser(identifier: Identifier, locale: LocaleCode, now: Date = new Date()): Promise<OtpUser> {
  const where: Prisma.UserWhereUniqueInput =
    identifier.kind === "email" ? { email: identifier.value } : { phone: identifier.value };
  const existing = await prisma.user.findUnique({
    where,
    select: { ...otpUserSelect, emailVerified: true, phoneVerified: true },
  });
  if (existing) {
    if (!sameStoredIdentifier(identifier, existing)) throw new OtpIdentifierConflictError();
    const verifiedAt = identifier.kind === "email" ? existing.emailVerified : existing.phoneVerified;
    if (!verifiedAt) {
      await prisma.user.update({
        where: { id: existing.id },
        data: identifier.kind === "email" ? { emailVerified: now } : { phoneVerified: now },
      });
    }
    return pickOtpUser(existing);
  }
  if (!isNormalizedIdentifier(identifier)) throw new OtpIdentifierConflictError();

  try {
    return await prisma.user.create({
      data:
        identifier.kind === "email"
          ? { email: identifier.value, emailVerified: now, role: "CUSTOMER", preferredLocale: toDbLocale(locale) }
          : { phone: identifier.value, phoneVerified: now, role: "CUSTOMER", preferredLocale: toDbLocale(locale) },
      select: otpUserSelect,
    });
  } catch (error) {
    // Two first sign-ins for the same identifier at once: the other request created the user.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const created = await prisma.user.findUnique({ where, select: otpUserSelect });
      if (created) {
        if (!sameStoredIdentifier(identifier, created)) throw new OtpIdentifierConflictError();
        return created;
      }
    }
    throw error;
  }
}

function pickOtpUser(user: OtpUser): OtpUser {
  return { id: user.id, name: user.name, email: user.email, phone: user.phone, image: user.image, role: user.role, isBlocked: user.isBlocked };
}
