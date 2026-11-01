"use server";

/**
 * Sign-in server actions for the login modal / page.
 *
 *   requestOtp({ identifier, locale })        → send a one-time code
 *   signInWithOtp({ identifier, code, locale }) → verify it and set the session cookie
 *   signOutAction()                           → clear the session cookie
 *   getAuthProviders()                        → which optional providers are configured
 *
 * The client may instead call `signIn("otp", { identifier, code, locale, redirect: false })`
 * from next-auth/react; both paths end in the same Credentials provider.
 */
import { AuthError, CredentialsSignin } from "next-auth";
import { z } from "zod";
import { signIn, signOut } from "@/auth";
import { isLocaleCode, type LocaleCode } from "@/config/site";
import {
  issueOtp,
  OTP_RESEND_COOLDOWN_SEC,
  OTP_TTL_SEC,
  revokeOtp,
  type OtpSignInErrorCode,
} from "@/lib/auth/otp";
import { getOtpSender } from "@/lib/auth/otp-sender";
import { googleAuthEnabled } from "@/lib/env";
import { maskIdentifier, parseIdentifier } from "@/lib/identifier";
import { getRequestIp } from "@/lib/request-ip";

const localeSchema = z.custom<LocaleCode>((value) => typeof value === "string" && isLocaleCode(value));

const requestOtpSchema = z.object({
  identifier: z.string().max(200),
  locale: localeSchema,
});

export type RequestOtpResult =
  | {
      ok: true;
      channel: "email" | "phone";
      /** e.g. "a***x@example.com" / "+49******0004" for "we sent a code to …". */
      maskedIdentifier: string;
      expiresInSec: number;
      /** Seconds until "send again" may be used. */
      resendInSec: number;
      /** Only outside production and only when the code went to the server console. */
      devCode?: string;
    }
  | { ok: false; error: "invalid_identifier" | "rate_limited" | "send_failed"; retryAfterSec?: number };

/**
 * Sends a one-time code to an email address or phone number. Works for new
 * and existing accounts alike (the account is created on first sign-in), so
 * the response never reveals whether an account exists.
 *
 * `rate_limited` + `retryAfterSec` covers every issuing limit of
 * src/lib/auth/otp.ts: the 60 s resend cooldown, 5 codes per hour per
 * identifier, 20 per hour per IP, too many wrong codes for the identifier in
 * 24 h, and too many wrong codes from this IP in 15 min (IP limits only apply
 * when TRUSTED_PROXY_COUNT is configured, see src/lib/request-ip.ts).
 * Non-ASCII email addresses are `invalid_identifier` (src/lib/identifier.ts).
 */
export async function requestOtp(input: { identifier: string; locale: LocaleCode }): Promise<RequestOtpResult> {
  const parsed = requestOtpSchema.safeParse(input);
  const identifier = parsed.success ? parseIdentifier(parsed.data.identifier) : null;
  if (!parsed.success || !identifier) return { ok: false, error: "invalid_identifier" };

  const issued = await issueOtp({ identifier, ip: await getRequestIp() });
  if (!issued.ok) return { ok: false, error: "rate_limited", retryAfterSec: issued.retryAfterSec };

  const sender = getOtpSender(identifier.kind);
  try {
    await sender.send({ identifier: identifier.value, channel: identifier.kind, code: issued.code, locale: parsed.data.locale });
  } catch (error) {
    console.error(`[otp] delivery via ${sender.name} failed`, error);
    // The code was never delivered: make it unusable, but keep the row so the rate limits still apply.
    await revokeOtp(issued.id);
    return { ok: false, error: "send_failed", retryAfterSec: OTP_RESEND_COOLDOWN_SEC };
  }

  return {
    ok: true,
    channel: identifier.kind,
    maskedIdentifier: maskIdentifier(identifier),
    expiresInSec: OTP_TTL_SEC,
    resendInSec: OTP_RESEND_COOLDOWN_SEC,
    ...(process.env.NODE_ENV !== "production" && sender.name === "console" ? { devCode: issued.code } : {}),
  };
}

const signInWithOtpSchema = z.object({
  identifier: z.string().max(200),
  code: z.string().max(16),
  locale: localeSchema,
});

export type SignInWithOtpResult = { ok: true } | { ok: false; error: OtpSignInErrorCode | "unknown" };

const OTP_ERROR_CODES: readonly string[] = ["invalid_code", "expired", "too_many_attempts", "invalid_identifier", "blocked"];

const isOtpErrorCode = (code: string): code is OtpSignInErrorCode => OTP_ERROR_CODES.includes(code);

/**
 * Verifies a code and signs in (sets the session cookie). New users are
 * created here with `preferredLocale = locale`. Afterwards the client should
 * `router.refresh()` and merge its guest cart / favorites.
 */
export async function signInWithOtp(input: {
  identifier: string;
  code: string;
  locale: LocaleCode;
}): Promise<SignInWithOtpResult> {
  const parsed = signInWithOtpSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.path[0] === "code" ? "invalid_code" : "invalid_identifier" };
  }
  try {
    await signIn("otp", { ...parsed.data, redirect: false });
    return { ok: true };
  } catch (error) {
    if (error instanceof CredentialsSignin && isOtpErrorCode(error.code)) {
      return { ok: false, error: error.code };
    }
    if (error instanceof AuthError) {
      console.error("[auth] sign-in failed", error);
      return { ok: false, error: "unknown" };
    }
    throw error;
  }
}

/** Clears the session cookie. The client should then reset its cart / favorites stores and refresh. */
export async function signOutAction(): Promise<{ ok: true }> {
  await signOut({ redirect: false });
  return { ok: true };
}

/** Optional providers for the login UI (credentials are never exposed). */
export async function getAuthProviders(): Promise<{ google: boolean }> {
  return { google: googleAuthEnabled() };
}
