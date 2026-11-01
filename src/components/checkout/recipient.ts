/**
 * Recipient fields of the checkout (client-safe). The schema mirrors
 * `placeOrderInputSchema.recipient` in src/lib/orders.ts, which stays the
 * authority: the server validates again and reports failures as
 * `fieldErrors["recipient.<field>"]`. Error messages are keys under
 * `addressForm.errors` ("required", "tooShort", "tooLong", "phone", "email").
 */
import { z } from "zod";
import { phoneSchema } from "@/lib/validation/address";

export const RECIPIENT_NAME_MIN = 2;
export const RECIPIENT_NAME_MAX = 100;
export const RECIPIENT_EMAIL_MAX = 191;

export const recipientSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, { error: "required" })
    .min(RECIPIENT_NAME_MIN, { error: "tooShort" })
    .max(RECIPIENT_NAME_MAX, { error: "tooLong" }),
  phone: phoneSchema,
  email: z
    .string()
    .trim()
    .max(RECIPIENT_EMAIL_MAX, { error: "tooLong" })
    .optional()
    .transform((value) => (value ? value : undefined))
    .pipe(z.email({ error: "email" }).optional()),
});

export type RecipientField = "name" | "phone" | "email";
export type RecipientValues = Record<RecipientField, string>;
export type RecipientParsed = z.output<typeof recipientSchema>;

export const RECIPIENT_FIELDS: readonly RecipientField[] = ["name", "phone", "email"];

export type RecipientErrorKey = "required" | "tooShort" | "tooLong" | "phone" | "email" | "invalid";
export type RecipientErrors = Partial<Record<RecipientField, RecipientErrorKey>>;

const KNOWN_KEYS: ReadonlySet<string> = new Set(["required", "tooShort", "tooLong", "phone", "email"]);

export const toRecipientErrorKey = (message: string): RecipientErrorKey =>
  KNOWN_KEYS.has(message) ? (message as RecipientErrorKey) : "invalid";

const isRecipientField = (value: string): value is RecipientField => (RECIPIENT_FIELDS as readonly string[]).includes(value);

export function validateRecipient(values: RecipientValues): { success: true; data: RecipientParsed; errors: RecipientErrors } | { success: false; errors: RecipientErrors } {
  const result = recipientSchema.safeParse(values);
  if (result.success) return { success: true, data: result.data, errors: {} };
  const errors: RecipientErrors = {};
  for (const issue of result.error.issues) {
    const field = String(issue.path[0] ?? "");
    if (isRecipientField(field) && !errors[field]) errors[field] = toRecipientErrorKey(issue.message);
  }
  return { success: false, errors };
}

/** `fieldErrors` of a placeOrder failure ("recipient.phone" → "phone") restricted to the recipient fields. */
export function recipientServerErrors(fieldErrors: Readonly<Record<string, string>> | undefined): RecipientErrors {
  const errors: RecipientErrors = {};
  if (!fieldErrors) return errors;
  for (const [path, message] of Object.entries(fieldErrors)) {
    const [scope, field] = path.split(".");
    if (scope === "recipient" && field && isRecipientField(field) && !errors[field]) errors[field] = toRecipientErrorKey(message);
  }
  return errors;
}
