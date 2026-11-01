/**
 * Promo code form schema and status rule (ISOMORPHIC: the editor drawer, the table
 * and src/lib/admin/promos.ts / src/actions/admin/promos.ts share them).
 *
 * Compatible with quotePromo (src/lib/promo.ts): codes are stored upper-case (the
 * column collation also makes them unique case-insensitively), PERCENT discounts the
 * eligible goods by `value` %, FIXED by `value` in the order currency, FREE_SHIPPING
 * waives delivery (value stored as 0). `minTotal` applies to the eligible subtotal,
 * `categoryId` limits it to a category subtree (any level).
 */
import { z } from "zod";
import {
  encodeMessage,
  endAfterStart,
  formError,
  optionalDateTimeField,
  optionalDecimalField,
  optionalIdField,
  optionalIntField,
  requiredText,
} from "@/components/admin/form/schema";

export const PROMO_TYPES = ["PERCENT", "FIXED", "FREE_SHIPPING"] as const;
export type PromoTypeKey = (typeof PROMO_TYPES)[number];

/** Upper-case letters, digits, "_" and "-", 3–32 characters (the column holds 40). */
export const PROMO_CODE_PATTERN = /^[A-Z0-9_-]{3,32}$/;
export const PROMO_CODE_MAX = 32;
export const PERCENT_MIN = 1;
export const PERCENT_MAX = 90;
export const FIXED_MAX = 100_000;
export const MIN_TOTAL_MAX = 1_000_000;
export const USAGE_LIMIT_MAX = 10_000_000;

/** What the code input does on every keystroke: upper-case, no spaces. */
export const normalizePromoCodeInput = (value: string): string => value.toUpperCase().replace(/\s+/g, "");

const codeField = requiredText({ min: 3, max: PROMO_CODE_MAX })
  .transform((value) => value.toUpperCase())
  .refine((value) => PROMO_CODE_PATTERN.test(value), encodeMessage("admin.promos.errors.code"));

export const promoFormSchema = z
  .object({
    code: codeField,
    type: z.enum(PROMO_TYPES, { error: formError("option") }),
    /** Percent for PERCENT, amount for FIXED; ignored (stored as 0) for FREE_SHIPPING. */
    value: z.number({ error: formError("number") }).nullable().optional(),
    minTotal: optionalDecimalField({ min: 0, max: MIN_TOTAL_MAX, decimals: 2 }),
    startsAt: optionalDateTimeField(),
    endsAt: optionalDateTimeField(),
    usageLimit: optionalIntField({ min: 1, max: USAGE_LIMIT_MAX }),
    categoryId: optionalIdField(),
    isActive: z.boolean(),
  })
  .superRefine((value, ctx) => {
    endAfterStart("startsAt", "endsAt")(value, ctx);
    const amount = value.value;
    if (value.type === "FREE_SHIPPING") return;
    if (amount === null || amount === undefined) {
      ctx.addIssue({ code: "custom", path: ["value"], message: formError("required") });
      return;
    }
    if (!Number.isFinite(amount)) {
      ctx.addIssue({ code: "custom", path: ["value"], message: formError("number") });
      return;
    }
    if (value.type === "PERCENT") {
      if (!Number.isInteger(amount)) ctx.addIssue({ code: "custom", path: ["value"], message: formError("integer") });
      else if (amount < PERCENT_MIN) ctx.addIssue({ code: "custom", path: ["value"], message: formError("min", { min: PERCENT_MIN }) });
      else if (amount > PERCENT_MAX) ctx.addIssue({ code: "custom", path: ["value"], message: formError("max", { max: PERCENT_MAX }) });
      return;
    }
    if (amount <= 0) ctx.addIssue({ code: "custom", path: ["value"], message: formError("greaterThan", { min: 0 }) });
    else if (amount > FIXED_MAX) ctx.addIssue({ code: "custom", path: ["value"], message: formError("max", { max: FIXED_MAX }) });
    else if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) ctx.addIssue({ code: "custom", path: ["value"], message: formError("decimals", { max: 2 }) });
  })
  .transform((value) => ({ ...value, value: value.type === "FREE_SHIPPING" ? 0 : (value.value ?? 0) }));

export type PromoFormInput = z.input<typeof promoFormSchema>;
export type PromoFormOutput = z.output<typeof promoFormSchema>;

// ---------------------------------------------------------------------------
// Status (computed; the same order of checks as quotePromo)
// ---------------------------------------------------------------------------

export const PROMO_STATUSES = ["active", "scheduled", "expired", "exhausted", "inactive"] as const;
export type PromoStatus = (typeof PROMO_STATUSES)[number];

export interface PromoStatusInput {
  isActive: boolean;
  startsAt: string | Date | null;
  endsAt: string | Date | null;
  usageLimit: number | null;
  usedCount: number;
}

const time = (value: string | Date | null): number | null => (value === null ? null : new Date(value).getTime());

/**
 * inactive (switched off) → expired (ended) → scheduled (not started) → exhausted
 * (usage limit reached) → active. A code is accepted at checkout only when "active".
 */
export function promoStatusOf(promo: PromoStatusInput, now: Date = new Date()): PromoStatus {
  if (!promo.isActive) return "inactive";
  const at = now.getTime();
  const end = time(promo.endsAt);
  if (end !== null && end < at) return "expired";
  const start = time(promo.startsAt);
  if (start !== null && start > at) return "scheduled";
  if (promo.usageLimit !== null && promo.usedCount >= promo.usageLimit) return "exhausted";
  return "active";
}
