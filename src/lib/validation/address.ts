/**
 * Address validation shared by checkout (courier form), the account address
 * book and the server actions. Client-safe.
 *
 * Error messages are i18n KEYS under `addressForm.errors` (e.g. "required",
 * "phone"), so the UI renders `t(`addressForm.errors.${issue.message}`)`.
 */
import { z } from "zod";
import { normalizePhone } from "@/lib/identifier";

/** Countries offered in the country select (labels come from Intl.DisplayNames). */
export const SUPPORTED_COUNTRIES = ["US", "BR", "RU", "BD", "ES", "CN", "DE", "FR", "TR", "GB", "IT", "PT", "IN", "KZ"] as const;
export type CountryCode = (typeof SUPPORTED_COUNTRIES)[number];

const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(1, { error: "required" })
    .min(min, { error: "tooShort" })
    .max(max, { error: "tooLong" });

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { error: "tooLong" })
    .optional()
    .transform((value) => (value ? value : undefined));

export const phoneSchema = z
  .string()
  .trim()
  .min(1, { error: "required" })
  .transform((value, ctx) => {
    const phone = normalizePhone(value);
    if (!phone) {
      ctx.addIssue({ code: "custom", message: "phone" });
      return z.NEVER;
    }
    return phone;
  });

/** Where the parcel goes (checkout courier form). Recipient name/phone are a separate section there. */
export const addressFieldsSchema = z.object({
  country: z.enum(SUPPORTED_COUNTRIES, { error: "country" }),
  city: text(2, 100),
  street: text(2, 150),
  building: text(1, 40),
  apartment: optionalText(40),
  postalCode: z
    .string()
    .trim()
    .min(1, { error: "required" })
    .regex(/^[A-Za-z0-9][A-Za-z0-9 -]{1,10}[A-Za-z0-9]$/, { error: "postalCode" }),
  comment: optionalText(500),
});

/** A saved address in the account address book (includes the recipient). */
export const addressInputSchema = addressFieldsSchema.extend({
  fullName: text(2, 100),
  phone: phoneSchema,
});

export type AddressFieldsInput = z.input<typeof addressFieldsSchema>;
export type AddressFields = z.output<typeof addressFieldsSchema>;
export type AddressInput = z.input<typeof addressInputSchema>;
export type AddressValues = z.output<typeof addressInputSchema>;

/** Messages above that are keys under `addressForm.errors` (anything else is mapped to "invalid"). */
const ADDRESS_ERROR_MESSAGE_KEYS: ReadonlySet<string> = new Set(["required", "tooShort", "tooLong", "phone", "postalCode", "country", "email", "invalid"]);

/**
 * Field → error key, for rendering a form from a failed safeParse. Values are
 * always keys under `addressForm.errors`: Zod's own English messages (e.g. a
 * number or null where a string was expected) become "invalid".
 */
export function addressErrors(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "");
    if (field && !result[field]) result[field] = ADDRESS_ERROR_MESSAGE_KEYS.has(issue.message) ? issue.message : "invalid";
  }
  return result;
}
