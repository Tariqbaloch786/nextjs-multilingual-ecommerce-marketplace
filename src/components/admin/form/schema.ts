/**
 * Zod helpers for admin forms — ISOMORPHIC (no "use client"): import them in
 * client forms (through `useAdminForm`) AND in server actions, so both sides
 * validate with the same schema.
 *
 * Messages are i18n KEYS, never English text. A message may carry ICU values
 * with the "key|{json}" convention:
 *
 *   "admin.form.errors.required"
 *   "admin.form.errors.tooShort|{\"min\":3}"
 *
 * `formError(code, values)` builds them; `<FieldError>` (and `translateMessage`)
 * decode and translate them. Feature agents may use their own keys under
 * `admin.<area>.errors.*` with the same convention (`encodeMessage`).
 *
 * Every builder below is IDEMPOTENT: parsing its own output again gives the
 * same output ("" → null stays null, ISO strings stay strings), so a server
 * action can re-parse the values AdminForm hands to `onSubmit` with the same
 * schema.
 */
import { z } from "zod";
import type { $ZodRawIssue } from "zod/v4/core";

/** Codes under `admin.form.errors.*` (see messages/en.json for the texts and their ICU values). */
export const ADMIN_FORM_ERROR_CODES = [
  "required",
  "tooShort", // {min}
  "tooLong", // {max}
  "number",
  "integer",
  "min", // {min}
  "max", // {max}
  "greaterThan", // {min}
  "lessThan", // {max}
  "decimals", // {max}
  "multipleOf", // {divisor}
  "tooFew", // {min}
  "tooMany", // {max}
  "email",
  "url",
  "slug",
  "slugTaken",
  "taken",
  "hexColor",
  "phone",
  "date",
  "dateOrder",
  "option",
  "invalid",
] as const;
export type AdminFormErrorCode = (typeof ADMIN_FORM_ERROR_CODES)[number];

const ERROR_PREFIX = "admin.form.errors.";
const SEPARATOR = "|";

/** ICU values carried by an encoded message. */
export type MessageValues = Record<string, string | number>;

/** "key" or "key|{json}". */
export function encodeMessage(key: string, values?: MessageValues): string {
  return values && Object.keys(values).length > 0 ? `${key}${SEPARATOR}${JSON.stringify(values)}` : key;
}

/** Inverse of `encodeMessage`; malformed JSON keeps the key and drops the values. */
export function decodeMessage(message: string): { key: string; values?: MessageValues } {
  const index = message.indexOf(SEPARATOR);
  if (index < 0) return { key: message };
  const key = message.slice(0, index);
  try {
    const parsed: unknown = JSON.parse(message.slice(index + 1));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const values: MessageValues = {};
      for (const [name, value] of Object.entries(parsed)) {
        if (typeof value === "string" || typeof value === "number") values[name] = value;
      }
      return { key, values };
    }
  } catch {
    // fall through
  }
  return { key };
}

/** Encoded `admin.form.errors.<code>` message. */
export function formError(code: AdminFormErrorCode, values?: MessageValues): string {
  return encodeMessage(`${ERROR_PREFIX}${code}`, values);
}

const toNumber = (value: number | bigint) => Number(value);

/** Decimal places of a step such as 0.01 (→ 2); null when it is not a power of ten. */
function decimalsOfStep(step: number): number | null {
  if (step <= 0 || step >= 1) return null;
  const decimals = Math.round(-Math.log10(step));
  return Math.abs(step - 10 ** -decimals) < 1e-12 ? decimals : null;
}

/**
 * Zod 4 error map that turns every built-in issue into an `admin.form.errors.*`
 * key (schema-level messages still win). `useAdminForm` passes it to the
 * resolver; server actions pass it to `safeParse(input, { error: adminIssueMessage })`
 * (or use `parseAdminInput`).
 */
export function adminIssueMessage(issue: $ZodRawIssue): string {
  const input = issue.input;
  switch (issue.code) {
    case "invalid_type": {
      if (input === undefined || input === null || input === "") return formError("required");
      const expected = issue.expected;
      if (expected === "int") return formError("integer");
      if (expected === "number" || expected === "bigint" || expected === "nan") return formError("number");
      if (expected === "date") return formError("date");
      return formError("invalid");
    }
    case "too_small": {
      const min = toNumber(issue.minimum);
      if (issue.origin === "string") return min <= 1 ? formError("required") : formError("tooShort", { min });
      if (issue.origin === "array" || issue.origin === "set") return min <= 1 ? formError("required") : formError("tooFew", { min });
      if (issue.origin === "date") return formError("date");
      return issue.inclusive === false ? formError("greaterThan", { min }) : formError("min", { min });
    }
    case "too_big": {
      const max = toNumber(issue.maximum);
      if (issue.origin === "string") return formError("tooLong", { max });
      if (issue.origin === "array" || issue.origin === "set") return formError("tooMany", { max });
      if (issue.origin === "date") return formError("date");
      return issue.inclusive === false ? formError("lessThan", { max }) : formError("max", { max });
    }
    case "invalid_format": {
      if (issue.format === "email") return formError("email");
      if (issue.format === "url") return formError("url");
      if (issue.format === "datetime" || issue.format === "date" || issue.format === "time") return formError("date");
      return formError("invalid");
    }
    case "not_multiple_of": {
      const decimals = decimalsOfStep(issue.divisor);
      return decimals !== null ? formError("decimals", { max: decimals }) : formError("multipleOf", { divisor: issue.divisor });
    }
    case "invalid_value":
      return formError("option");
    default:
      return formError("invalid");
  }
}

/** Issue path → form field name ("translations.ru.name"); "root" for form-level issues. */
export function issuePath(path: readonly PropertyKey[]): string {
  return path.length === 0 ? "root" : path.map((segment) => String(segment)).join(".");
}

/** First message per field from a ZodError (keys are dotted RHF paths). */
export function toFieldErrors(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issuePath(issue.path);
    if (!(path in fieldErrors)) fieldErrors[path] = issue.message;
  }
  return fieldErrors;
}

/**
 * Server-action helper: parse with the admin error map and return either the
 * data or the field errors in the shape every admin action returns.
 *
 * ```ts
 * const parsed = parseAdminInput(brandSchema, input);
 * if (!parsed.ok) return { ok: false, error: "validation", fieldErrors: parsed.fieldErrors };
 * ```
 */
export function parseAdminInput<S extends z.ZodType>(
  schema: S,
  input: unknown,
): { ok: true; data: z.output<S> } | { ok: false; fieldErrors: Record<string, string> } {
  const result = schema.safeParse(input, { error: adminIssueMessage });
  return result.success ? { ok: true, data: result.data } : { ok: false, fieldErrors: toFieldErrors(result.error) };
}

/* ------------------------------------------------------------------ */
/* Builders                                                            */
/* ------------------------------------------------------------------ */

/** Lower-case Latin letters/digits separated by single hyphens (what `slugify` produces). */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** "#RRGGBB" (either case). */
export const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const MAX_INT = 2_147_483_647;

/** Trimmed required text. */
export function requiredText({ min = 1, max = 255 }: { min?: number; max?: number } = {}) {
  let schema = z.string({ error: (issue) => (issue.input == null ? formError("required") : formError("invalid")) }).trim().min(1, formError("required"));
  if (min > 1) schema = schema.min(min, formError("tooShort", { min }));
  return schema.max(max, formError("tooLong", { max }));
}

/** Trimmed optional text: "" (or null) → null. */
export function optionalText({ max = 255 }: { max?: number } = {}) {
  return z
    .string({ error: formError("invalid") })
    .trim()
    .max(max, formError("tooLong", { max }))
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));
}

/** Long text (descriptions, rich text source); required unless `required: false` ("" → null). */
export function longText({ max = 20_000, required = true, min = 1 }: { max?: number; required?: boolean; min?: number } = {}) {
  return required ? requiredText({ min, max }) : optionalText({ max });
}

/** URL slug ("summer-dress-blue"); uniqueness is checked by the action (`formError("slugTaken")`). */
export function slugField({ max = 100 }: { max?: number } = {}) {
  return requiredText({ max }).regex(SLUG_PATTERN, formError("slug"));
}

/** Email (ASCII only, lower-cased — the same rule as `normalizeEmail`); optional unless `required`. */
export function emailField({ required = false }: { required?: boolean } = {}) {
  const base = z.string({ error: formError("invalid") }).trim().toLowerCase();
  const checked = (schema: typeof base) =>
    schema.max(254, formError("tooLong", { max: 254 })).refine((value) => value === "" || isEmailLike(value), formError("email"));
  if (required) return checked(base.min(1, formError("required")));
  return checked(base)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));
}

/** Shape check only (ASCII local part and domain with a TLD); identity rules stay in `src/lib/identifier.ts`. */
function isEmailLike(value: string): boolean {
  return /^[\x21-\x3f\x41-\x7e]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,63}$/.test(value) && !value.includes("..");
}

/** Absolute http(s) URL, or with `allowRelative` also "/path"; optional unless `required` ("" → null). */
export function urlField({ required = false, allowRelative = false, max = 2048 }: { required?: boolean; allowRelative?: boolean; max?: number } = {}) {
  const base = z.string({ error: formError("invalid") }).trim();
  const checked = (schema: typeof base) =>
    schema.max(max, formError("tooLong", { max })).refine((value) => value === "" || isAllowedUrl(value, allowRelative), formError("url"));
  if (required) return checked(base.min(1, formError("required")));
  return checked(base)
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));
}

function isAllowedUrl(value: string, allowRelative: boolean): boolean {
  if (/[\s\\<>"'`]/.test(value)) return false;
  if (value.startsWith("/")) return allowRelative && !value.startsWith("//");
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname !== "";
  } catch {
    return false;
  }
}

/** "#RRGGBB", upper-cased. */
export function hexColorField() {
  return z
    .string()
    .trim()
    .min(1, formError("required"))
    .regex(HEX_COLOR_PATTERN, formError("hexColor"))
    .transform((value) => value.toUpperCase());
}

/** Number with optional bounds and decimal places (NumberField gives number | null, NaN for unparsable text). */
export function decimalField({ min, max, decimals = 2 }: { min?: number; max?: number; decimals?: number } = {}) {
  let schema = z.number({
    error: (issue) => (issue.input === null || issue.input === undefined ? formError("required") : formError("number")),
  });
  if (min !== undefined) schema = schema.min(min, formError("min", { min }));
  if (max !== undefined) schema = schema.max(max, formError("max", { max }));
  return schema.refine((value) => hasAtMostDecimals(value, decimals), decimals === 0 ? formError("integer") : formError("decimals", { max: decimals }));
}

/** Like `decimalField` but null is allowed (an empty input). */
export function optionalDecimalField(options: { min?: number; max?: number; decimals?: number } = {}) {
  return decimalField(options).nullable().optional().transform((value) => value ?? null);
}

/** Integer with optional bounds. */
export function intField({ min, max = MAX_INT }: { min?: number; max?: number } = {}) {
  let schema = z
    .number({ error: (issue) => (issue.input === null || issue.input === undefined ? formError("required") : formError("number")) })
    .int(formError("integer"));
  if (min !== undefined) schema = schema.min(min, formError("min", { min }));
  return schema.max(max, formError("max", { max }));
}

/** Like `intField` but null is allowed. */
export function optionalIntField(options: { min?: number; max?: number } = {}) {
  return intField(options).nullable().optional().transform((value) => value ?? null);
}

/** Database id chosen in a select / tree picker (positive integer, required). */
export function idField() {
  return z
    .number({ error: (issue) => (issue.input === null || issue.input === undefined ? formError("required") : formError("invalid")) })
    .int(formError("invalid"))
    .min(1, formError("required"))
    .max(MAX_INT, formError("invalid"));
}

/** Optional id (null = none). */
export function optionalIdField() {
  return idField().nullable().optional().transform((value) => value ?? null);
}

/** Price/money: ≥ 0, two decimals. */
export function moneyField({ min = 0, max = 1_000_000 }: { min?: number; max?: number } = {}) {
  return decimalField({ min, max, decimals: 2 });
}

/** Discount percent 1–99 (integer); null = no discount. */
export function percentField({ min = 1, max = 99 }: { min?: number; max?: number } = {}) {
  return optionalIntField({ min, max });
}

/** ISO 8601 timestamp (as DateTimeField produces, e.g. "2026-11-01T09:30:00.000Z"); required. */
export function dateTimeField() {
  return z
    .string({ error: (issue) => (issue.input == null ? formError("required") : formError("date")) })
    .min(1, formError("required"))
    .refine((value) => isIsoDateTime(value), formError("date"));
}

/** Optional ISO timestamp ("" / null → null). */
export function optionalDateTimeField() {
  return z
    .string()
    .refine((value) => value === "" || isIsoDateTime(value), formError("date"))
    .nullable()
    .optional()
    .transform((value) => (value ? value : null));
}

/** Whether `value` is an ISO 8601 date-time with a zone ("Z" or ±hh:mm). */
export function isIsoDateTime(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}

/** Whether `value` has at most `decimals` decimal places (tolerates binary floating-point noise). */
export function hasAtMostDecimals(value: number, decimals: number): boolean {
  if (!Number.isFinite(value)) return false;
  const scaled = value * 10 ** decimals;
  return Math.abs(scaled - Math.round(scaled)) < 1e-6;
}

/**
 * Refinement for "end after start" pairs (banner windows, promo dates):
 *
 * ```ts
 * z.object({ startsAt: optionalDateTimeField(), endsAt: optionalDateTimeField() })
 *   .superRefine(endAfterStart("startsAt", "endsAt"))
 * ```
 * Adds `admin.form.errors.dateOrder` on the end field when both are set and end ≤ start.
 */
export function endAfterStart<K extends string>(startKey: K, endKey: K) {
  return (value: Record<K, string | null | undefined>, ctx: z.RefinementCtx) => {
    const start = value[startKey];
    const end = value[endKey];
    if (start && end && Date.parse(end) <= Date.parse(start)) {
      ctx.addIssue({ code: "custom", path: [endKey], message: formError("dateOrder") });
    }
  };
}
