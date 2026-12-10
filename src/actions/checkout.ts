"use server";

/**
 * Checkout server actions (signed-in shoppers only). Result types live in
 * src/lib/orders.ts (`ApplyPromoResult`, `PlaceOrderResult`,
 * `ConfirmOrderPaymentResult`, `ResumeOrderPaymentResult`, `CheckoutSummary`);
 * import them with `import type`.
 *
 * Per-user rate limits (src/lib/rate-limit.ts; generous enough that a shopper
 * never meets them, they stop scripted abuse): placing orders 20 / 10 min,
 * promo checks 30 / 10 min (code guessing), Stripe payment confirmations
 * 60 / 10 min and resumes 30 / 10 min (each one calls the payment provider).
 * A refused call returns `{ ok: false, error: "rate_limited", retryAfterSec }`.
 */
import { z } from "zod";
import { DEFAULT_LOCALE, isLocaleCode, type LocaleCode } from "@/config/site";
import { AuthRequiredError, requireSessionUser, type SessionUser } from "@/lib/auth/session";
import {
  confirmOrderPayment,
  getCheckoutSummary,
  placeOrder,
  placeOrderInputSchema,
  resumeOrderPayment,
  zodFieldErrors,
  type ApplyPromoResult,
  type CheckoutSummary,
  type ConfirmOrderPaymentResult,
  type PlaceOrderResult,
  type ResumeOrderPaymentResult,
} from "@/lib/orders";
import { MAX_PROMO_CODE_LENGTH } from "@/lib/promo";
import { consumeRateLimit, retryAfterSeconds, type RateLimitOptions } from "@/lib/rate-limit";

type AuthError = { ok: false; error: "auth_required" };
type InvalidInput = { ok: false; error: "invalid_input" };

type RateLimited = { ok: false; error: "rate_limited"; retryAfterSec: number };

const localeSchema = z.custom<LocaleCode>((value) => typeof value === "string" && isLocaleCode(value));

const TEN_MINUTES = 10 * 60 * 1000;
const PLACE_ORDER_LIMIT: RateLimitOptions = { limit: 20, windowMs: TEN_MINUTES };
const APPLY_PROMO_LIMIT: RateLimitOptions = { limit: 30, windowMs: TEN_MINUTES };
const CONFIRM_PAYMENT_LIMIT: RateLimitOptions = { limit: 60, windowMs: TEN_MINUTES };
const RESUME_PAYMENT_LIMIT: RateLimitOptions = { limit: 30, windowMs: TEN_MINUTES };

/** Counts one call of `action` for the user; the rate_limited result when over the limit, else null. */
async function limitFor(action: string, user: SessionUser, rule: RateLimitOptions): Promise<RateLimited | null> {
  const result = await consumeRateLimit(`checkout-${action}:${user.id}`, rule);
  return result.allowed ? null : { ok: false, error: "rate_limited", retryAfterSec: retryAfterSeconds(result) };
}

/** Runs `fn` for the signed-in user; maps a missing session to `auth_required`. */
async function withUser<T>(fn: (user: SessionUser) => Promise<T>): Promise<T | AuthError> {
  let user: SessionUser;
  try {
    user = await requireSessionUser();
  } catch (error) {
    if (error instanceof AuthRequiredError) return { ok: false, error: "auth_required" };
    throw error;
  }
  return fn(user);
}

const applyPromoSchema = z.object({
  code: z.string().trim().min(1).max(MAX_PROMO_CODE_LENGTH),
  /** Locale of the checkout page (decides the currency of the totals); defaults to en. */
  locale: localeSchema.optional(),
});

/**
 * Validates a promo code (`{ code, locale? }`) against the user's selected DB
 * cart lines at current prices and returns the quote with the resulting
 * totals. Nothing is stored: the code is sent again with placeOrderAction.
 * Computed by getCheckoutSummary, so every amount is in the locale's display
 * currency (FIXED values and minTotal converted at the same rate) and equals
 * what the checkout page and placeOrder compute.
 */
export async function applyPromo(input: unknown): Promise<ApplyPromoResult> {
  const parsed = applyPromoSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const locale = parsed.data.locale ?? DEFAULT_LOCALE;
  return withUser(async (user): Promise<ApplyPromoResult> => {
    const limited = await limitFor("promo", user, APPLY_PROMO_LIMIT);
    if (limited) return limited;
    const summary = await getCheckoutSummary(user.id, locale, parsed.data.code);
    if (summary.lines.length === 0) return { ok: false, error: "empty_cart" };
    if (!summary.promo) {
      return {
        ok: false,
        error: "promo_invalid",
        promoError: summary.promoError ?? "not_found",
        ...(summary.minTotal !== undefined ? { minTotal: summary.minTotal } : {}),
        currency: summary.currency,
      };
    }
    return { ok: true, quote: summary.promo, totals: summary.totals, currency: summary.currency };
  });
}

const summarySchema = z.object({
  locale: localeSchema,
  promoCode: z.string().trim().max(MAX_PROMO_CODE_LENGTH).optional(),
});

/** Re-reads the checkout lines and totals (`{ locale, promoCode? }`), e.g. after price_changed / stock_changed. */
export async function loadCheckoutSummary(input: unknown): Promise<{ ok: true; summary: CheckoutSummary } | AuthError | InvalidInput> {
  const parsed = summarySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => ({
    ok: true as const,
    summary: await getCheckoutSummary(user.id, parsed.data.locale, parsed.data.promoCode),
  }));
}

/** Places the order from the selected cart lines (input: PlaceOrderInput); see placeOrder for the result. */
export async function placeOrderAction(input: unknown): Promise<PlaceOrderResult | AuthError> {
  const parsed = placeOrderInputSchema.safeParse(input);
  return withUser(async (user): Promise<PlaceOrderResult> => {
    const limited = await limitFor("place", user, PLACE_ORDER_LIMIT);
    if (limited) return limited;
    if (!parsed.success) return { ok: false, error: "invalid_input", fieldErrors: zodFieldErrors(parsed.error) };
    return placeOrder(user.id, parsed.data);
  });
}

const numberSchema = z.object({ number: z.string().trim().regex(/^\d{4}-\d{6,}$/) });

/** After Stripe Elements confirmed the card (`{ number }`): re-checks the PaymentIntent and marks the order paid. */
export async function confirmStripePayment(input: unknown): Promise<ConfirmOrderPaymentResult | AuthError | InvalidInput | RateLimited> {
  const parsed = numberSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => (await limitFor("confirm", user, CONFIRM_PAYMENT_LIMIT)) ?? confirmOrderPayment(user.id, parsed.data.number));
}

/**
 * "Pay now" for one of the user's unpaid Stripe orders (`{ number }`), e.g.
 * after a decline or a closed tab. `requires_action` comes with a fresh
 * `clientSecret`: confirm it with Stripe Elements, then call
 * confirmStripePayment. `paid` / `processing`: nothing to pay. Errors:
 * not_found, not_payable (paid, cancelled or expired, or not a Stripe order),
 * provider_unavailable (Stripe not configured or unreachable), rate_limited.
 */
export async function resumeStripePayment(input: unknown): Promise<ResumeOrderPaymentResult | AuthError | InvalidInput | RateLimited> {
  const parsed = numberSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => (await limitFor("resume", user, RESUME_PAYMENT_LIMIT)) ?? resumeOrderPayment(user.id, parsed.data.number));
}
