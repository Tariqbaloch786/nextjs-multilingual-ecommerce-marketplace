"use server";

/**
 * Verified email / phone changes for signed-in users.
 *
 *   requestContactChange({ kind, value, locale })  → sends a one-time code to the NEW value
 *   confirmContactChange({ kind, value, code })    → checks the code, then stores the value as verified
 *
 * Why: the email and phone are sign-in identifiers. Storing one without proof
 * of ownership would let an attacker attach a victim's address to their own
 * account; the victim's later OTP or Google sign-ins would then land in (or
 * be blocked by) the attacker's account. So a value is only written after its
 * code was verified, and updateProfileAction refuses to set new values.
 *
 * Codes come from the sign-in OTP machinery (src/lib/auth/otp.ts) with the
 * same limits (60 s cooldown, 5 per hour per identifier, 20 per hour per IP,
 * 5 attempts, 5 minute validity). On top, each user may make
 * CONTACT_CHANGE_MAX_REQUESTS requests per window, because the `taken` answer
 * tells whether an address belongs to another account.
 *
 * confirmContactChange verifies the code BEFORE looking at availability, so
 * `taken` is only ever revealed there to someone who controls the address.
 * The development bypass code (DEV_OTP_BYPASS_CODE for demo identifiers) is
 * not accepted here: a contact change always needs the real code (the dev
 * toast shows it when codes go to the console).
 *
 * The email says what the code is for (purpose "contact_change" →
 * email.otpChange.*: "someone asked to add this address to an account; only
 * enter the code if it was you"), not the sign-in wording.
 *
 * Phone numbers: while phone codes are not delivered (production without an
 * SMS provider, see phoneSignInAvailable) both actions answer `unavailable`
 * for kind "phone", so no code is sent that would only reach the server log.
 */
import { z } from "zod";
import { unstable_update } from "@/auth";
import { isLocaleCode, type LocaleCode } from "@/config/site";
import {
  checkContactAvailability,
  phoneSignInAvailable,
  setVerifiedContact,
  takeContactChangeSlot,
  type ProfileDto,
} from "@/lib/account";
import { AuthRequiredError, requireSessionUser } from "@/lib/auth/session";
import { issueOtp, OTP_RESEND_COOLDOWN_SEC, OTP_TTL_SEC, revokeOtp, verifyOtp, type OtpVerifyError } from "@/lib/auth/otp";
import { getOtpSender } from "@/lib/auth/otp-sender";
import { maskIdentifier } from "@/lib/identifier";
import { getRequestIp } from "@/lib/request-ip";
import { CONTACT_INPUT_MAX, CONTACT_KINDS, normalizeContact } from "@/lib/validation/profile";

const localeSchema = z.custom<LocaleCode>((value) => typeof value === "string" && isLocaleCode(value));
const kindSchema = z.enum(CONTACT_KINDS);

const requestSchema = z.object({
  kind: kindSchema,
  value: z.string().max(CONTACT_INPUT_MAX),
  locale: localeSchema,
});

const confirmSchema = z.object({
  kind: kindSchema,
  value: z.string().max(CONTACT_INPUT_MAX),
  code: z.string().max(16),
});

export type RequestContactChangeResult =
  | {
      ok: true;
      channel: "email" | "phone";
      /** e.g. "a***x@example.com" / "+49******0004" for "we sent a code to …". */
      maskedIdentifier: string;
      expiresInSec: number;
      /** Seconds until "send a new code" may be used. */
      resendInSec: number;
      /** Only outside production and only when the code went to the server console. */
      devCode?: string;
    }
  | {
      ok: false;
      /** `unavailable`: phone numbers cannot be confirmed (no SMS provider in production). */
      error: "auth_required" | "invalid" | "unchanged" | "taken" | "unavailable" | "rate_limited" | "send_failed";
      retryAfterSec?: number;
    };

export type ConfirmContactChangeResult =
  | { ok: true; profile: ProfileDto }
  | { ok: false; error: "auth_required" | "invalid" | "unchanged" | "taken" | "unavailable" | OtpVerifyError };

/** The signed-in user's id, or null when signed out (other errors propagate). */
async function currentUserId(): Promise<number | null> {
  try {
    return (await requireSessionUser()).id;
  } catch (error) {
    if (error instanceof AuthRequiredError) return null;
    throw error;
  }
}

/**
 * Sends a one-time code to a new email / phone for the signed-in user.
 * `unchanged` when it already is the user's verified value, `taken` when
 * another account uses it.
 */
export async function requestContactChange(input: unknown): Promise<RequestContactChangeResult> {
  const userId = await currentUserId();
  if (userId === null) return { ok: false, error: "auth_required" };
  const parsed = requestSchema.safeParse(input);
  const value = parsed.success ? normalizeContact(parsed.data.kind, parsed.data.value) : null;
  if (!parsed.success || !value) return { ok: false, error: "invalid" };
  const { kind, locale } = parsed.data;
  if (kind === "phone" && !phoneSignInAvailable()) return { ok: false, error: "unavailable" };

  const slot = await takeContactChangeSlot(userId);
  if (!slot.ok) return { ok: false, error: "rate_limited", retryAfterSec: slot.retryAfterSec };

  const availability = await checkContactAvailability(userId, kind, value);
  if (availability === "not_found") return { ok: false, error: "auth_required" };
  if (availability !== "available") return { ok: false, error: availability };

  const identifier = { kind, value } as const;
  const issued = await issueOtp({ identifier, ip: await getRequestIp() });
  if (!issued.ok) return { ok: false, error: "rate_limited", retryAfterSec: issued.retryAfterSec };

  const sender = getOtpSender(kind);
  try {
    await sender.send({ identifier: value, channel: kind, code: issued.code, locale, purpose: "contact_change" });
  } catch (error) {
    console.error(`[contact-change] delivery via ${sender.name} failed`, error);
    // Never delivered: make the code unusable but keep the row for the rate limits.
    await revokeOtp(issued.id);
    return { ok: false, error: "send_failed", retryAfterSec: OTP_RESEND_COOLDOWN_SEC };
  }

  return {
    ok: true,
    channel: kind,
    maskedIdentifier: maskIdentifier(identifier),
    expiresInSec: OTP_TTL_SEC,
    resendInSec: OTP_RESEND_COOLDOWN_SEC,
    ...(process.env.NODE_ENV !== "production" && sender.name === "console" ? { devCode: issued.code } : {}),
  };
}

/**
 * Verifies the code sent to `value` and stores it as the user's verified
 * email / phone. Refreshes the session token on success.
 */
export async function confirmContactChange(input: unknown): Promise<ConfirmContactChangeResult> {
  const userId = await currentUserId();
  if (userId === null) return { ok: false, error: "auth_required" };
  const parsed = confirmSchema.safeParse(input);
  const value = parsed.success ? normalizeContact(parsed.data.kind, parsed.data.value) : null;
  if (!parsed.success || !value) return { ok: false, error: "invalid" };
  const { kind } = parsed.data;
  // Checked before verifyOtp so a code meant for something else is not consumed.
  if (kind === "phone" && !phoneSignInAvailable()) return { ok: false, error: "unavailable" };

  const verified = await verifyOtp({ identifier: value, code: parsed.data.code });
  if (!verified.ok) return { ok: false, error: verified.error };
  // The dev bypass proves nothing about ownership.
  if (verified.bypass) return { ok: false, error: "invalid_code" };

  const result = await setVerifiedContact(userId, kind, value);
  if (!result.ok) return { ok: false, error: result.error === "not_found" ? "auth_required" : result.error };

  try {
    // The JWT callback reloads email / phone from the database on trigger "update".
    await unstable_update({});
  } catch (error) {
    console.error("[contact-change] session refresh failed", error);
  }
  return { ok: true, profile: result.profile };
}
