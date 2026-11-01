/**
 * Profile validation shared by the account UI (instant validation) and
 * `updateProfileAction` / the contact-change actions. Client-safe.
 *
 * Every field is optional: `undefined` keeps the stored value, `null` or ""
 * clears it (name, email, phone, preferredLocale). Error messages are i18n
 * KEYS under `accountData.errors` ("nameTooShort", "email", …).
 * The name limits are repeated in the English texts of
 * `accountData.errors.nameTooShort` / `nameTooLong`; keep them in sync.
 *
 * SECURITY: `updateProfileAction` only changes the name and the email
 * language, and may CLEAR the email or phone. Setting a new email / phone
 * goes through `requestContactChange` + `confirmContactChange`
 * (src/actions/contact-change.ts), which prove ownership with a one-time code.
 */
import { z } from "zod";
import { LOCALE_CODES } from "@/config/site";
import { normalizeEmail, normalizePhone } from "@/lib/identifier";

export const PROFILE_NAME_MIN = 2;
export const PROFILE_NAME_MAX = 100;

/** The two sign-in identifiers a profile can hold. */
export const CONTACT_KINDS = ["email", "phone"] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

/** Upper bound for raw contact input before normalisation (emails are capped at 191 by normalizeEmail). */
export const CONTACT_INPUT_MAX = 320;

/** Normal form of a new email / phone ("" or invalid → null); same rules as sign-in. */
export function normalizeContact(kind: ContactKind, value: string): string | null {
  if (value.length > CONTACT_INPUT_MAX) return null;
  return kind === "email" ? normalizeEmail(value) : normalizePhone(value);
}

/** The sign-in identifiers of an account (ProfileDto has this shape). */
export interface ContactState {
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  phoneVerified: boolean;
}

/**
 * Whether the account still has a way to sign in after clearing the
 * identifiers flagged in `clear`: a remaining VERIFIED email, or a remaining
 * verified phone number while phone codes actually reach their owner
 * (`phoneSignIn`, see `phoneSignInAvailable` in src/lib/account.ts — false in
 * production without an SMS provider, where phone codes only go to the server
 * log). The one rule behind `updateProfile` (server) and the "Remove" buttons (UI).
 */
export function keepsSignInIdentifier(contacts: ContactState, clear: { email?: boolean; phone?: boolean }, phoneSignIn: boolean): boolean {
  const emailLeft = !clear.email && contacts.email !== null && contacts.emailVerified;
  const phoneLeft = !clear.phone && contacts.phone !== null && contacts.phoneVerified && phoneSignIn;
  return emailLeft || phoneLeft;
}

/** Keys under `accountData.errors` that field validation can produce. */
export const PROFILE_FIELD_ERROR_KEYS = ["nameTooShort", "nameTooLong", "email", "phone", "locale", "invalid"] as const;
export type ProfileFieldErrorKey = (typeof PROFILE_FIELD_ERROR_KEYS)[number];

export const PROFILE_FIELDS = ["name", "email", "phone", "preferredLocale"] as const;
export type ProfileField = (typeof PROFILE_FIELDS)[number];

const nameSchema = z
  .string()
  .trim()
  .max(PROFILE_NAME_MAX, { error: "nameTooLong" })
  .refine((value) => value.length === 0 || value.length >= PROFILE_NAME_MIN, { error: "nameTooShort" })
  .transform((value) => value || null);

const emailSchema = z
  .string()
  .trim()
  .max(320, { error: "email" })
  .transform((value, ctx) => {
    if (!value) return null;
    const email = normalizeEmail(value);
    if (!email) {
      ctx.addIssue({ code: "custom", message: "email" });
      return z.NEVER;
    }
    return email;
  });

const phoneSchema = z
  .string()
  .trim()
  .max(40, { error: "phone" })
  .transform((value, ctx) => {
    if (!value) return null;
    const phone = normalizePhone(value);
    if (!phone) {
      ctx.addIssue({ code: "custom", message: "phone" });
      return z.NEVER;
    }
    return phone;
  });

export const profileInputSchema = z.object({
  name: nameSchema.nullable().optional(),
  email: emailSchema.nullable().optional(),
  phone: phoneSchema.nullable().optional(),
  preferredLocale: z.enum(LOCALE_CODES, { error: "locale" }).nullable().optional(),
});

/** What the profile form sends. */
export type ProfileInput = z.input<typeof profileInputSchema>;
/** Normalised update: undefined = unchanged, null = cleared; email lower-cased, phone in E.164. */
export type ProfileUpdate = z.output<typeof profileInputSchema>;

function isProfileField(value: string): value is ProfileField {
  return (PROFILE_FIELDS as readonly string[]).includes(value);
}

function isProfileFieldErrorKey(value: string): value is ProfileFieldErrorKey {
  return (PROFILE_FIELD_ERROR_KEYS as readonly string[]).includes(value);
}

/** Field → error key (first issue per field), for rendering a failed safeParse. */
export function profileErrors(error: z.ZodError): Partial<Record<ProfileField, ProfileFieldErrorKey>> {
  const result: Partial<Record<ProfileField, ProfileFieldErrorKey>> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "");
    if (!isProfileField(field) || result[field]) continue;
    result[field] = isProfileFieldErrorKey(issue.message) ? issue.message : "invalid";
  }
  return result;
}
