/**
 * Stripe's integer amounts (client-safe: no Stripe SDK, no server imports).
 *
 * Order amounts are rounded to the currency's Intl minor unit by the money
 * rule (src/lib/money.ts). Stripe's API mostly agrees with Intl, with a few
 * exceptions where it wants another number of decimals in `amount`:
 *   - zero-decimal currencies (JPY, KRW, …): whole units;
 *   - three-decimal currencies (KWD, BHD, …): thousandths;
 *   - everything else, including HUF, ISK, IDR and COP that Intl shows
 *     without decimals: hundredths (Stripe's "two-decimal representation").
 * The browser (Payment Element amount) and the server (PaymentIntent, refund,
 * verification) both use stripeMinorUnits, so they always agree.
 */
import { currencyFractionDigits, roundMoney, toMinorUnits } from "@/lib/money";

/** Currencies Stripe charges in whole units (no cents). */
const ZERO_DECIMAL = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"]);

/** Currencies Stripe charges in thousandths. */
const THREE_DECIMAL = new Set(["BHD", "JOD", "KWD", "OMR", "TND"]);

/** Decimals Stripe expects in `amount` for `currency` (any case). */
export function stripeFractionDigits(currency: string): number {
  const code = currency.toUpperCase();
  if (ZERO_DECIMAL.has(code)) return 0;
  if (THREE_DECIMAL.has(code)) return 3;
  return 2;
}

/**
 * Major units → Stripe's integer `amount` (12.34 USD → 1234; 500 JPY → 500;
 * 1234 HUF → 123400). The amount is first rounded to the currency's minor
 * unit, exactly as the money rule stored it.
 */
export function stripeMinorUnits(amount: number, currency: string): number {
  const rounded = roundMoney(amount, currencyFractionDigits(currency));
  return toMinorUnits(rounded, { fractionDigits: stripeFractionDigits(currency) });
}
