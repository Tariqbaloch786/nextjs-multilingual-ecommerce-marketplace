"use server";

/**
 * Account server actions (signed-in users only).
 *
 *   updateProfileAction(input: ProfileInput)  → UpdateProfileActionResult
 *   getMyReviews({ locale })                  → { ok: true, reviews } | { ok: false, error }
 *
 * `updateProfileAction` changes the name and the email language and may
 * CLEAR the email or phone (only while the other one stays verified; in
 * production without an SMS provider the email cannot be cleared at all,
 * because phone codes are not delivered there — see updateProfile). A new
 * email / phone is rejected with `verification_required`: it must go through
 * `requestContactChange` + `confirmContactChange` (src/actions/contact-change.ts).
 *
 * Field errors are keys under `accountData.errors`; the other error codes map
 * to accountData.errors.{authRequired, notFound} and
 * account.contact.errors.{identifierRequired} in the account UI.
 */
import { z } from "zod";
import { unstable_update } from "@/auth";
import { isLocaleCode, type LocaleCode } from "@/config/site";
import { getUserReviews, updateProfile, type ProfileDto, type UpdateProfileError, type UserReviewDto } from "@/lib/account";
import { AuthRequiredError, requireSessionUser } from "@/lib/auth/session";
import { profileErrors, profileInputSchema, type ProfileField, type ProfileFieldErrorKey } from "@/lib/validation/profile";

export type UpdateProfileActionResult =
  | { ok: true; profile: ProfileDto }
  | { ok: false; error: "auth_required" | UpdateProfileError }
  | { ok: false; error: "validation"; fieldErrors: Partial<Record<ProfileField, ProfileFieldErrorKey>> };

export type MyReviewsResult = { ok: true; reviews: UserReviewDto[] } | { ok: false; error: "auth_required" | "validation" };

const localeSchema = z.custom<LocaleCode>((value) => typeof value === "string" && isLocaleCode(value));
const myReviewsSchema = z.object({ locale: localeSchema });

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
 * Updates the name and/or the preferred (email) language, or clears the email
 * or phone. Omitted fields stay unchanged; null or "" clears a field. On
 * success the session token is refreshed so its cached name/email/phone match the DB.
 */
export async function updateProfileAction(input: unknown): Promise<UpdateProfileActionResult> {
  const userId = await currentUserId();
  if (userId === null) return { ok: false, error: "auth_required" };
  const parsed = profileInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation", fieldErrors: profileErrors(parsed.error) };
  const result = await updateProfile(userId, parsed.data);
  if (!result.ok) return result;
  try {
    // The JWT callback reloads the user from the database on trigger "update".
    await unstable_update({});
  } catch (error) {
    console.error("[account] session refresh after profile update failed", error);
  }
  return result;
}

/** The signed-in user's reviews (newest first, including pending moderation) in `locale`. */
export async function getMyReviews(input: unknown): Promise<MyReviewsResult> {
  const userId = await currentUserId();
  if (userId === null) return { ok: false, error: "auth_required" };
  const parsed = myReviewsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  return { ok: true, reviews: await getUserReviews(userId, parsed.data.locale) };
}
