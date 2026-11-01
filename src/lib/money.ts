/**
 * Display-currency money helpers (client-safe, no server imports).
 *
 * Prices are stored in USD (DEFAULT_CURRENCY). Each storefront locale is mapped
 * to a display currency with a manual rate (admin Settings → Currencies); the
 * storefront converts at display time and orders snapshot the currency and the
 * rate at placement (Order.currency / Order.exchangeRate), so history never
 * changes when a rate does.
 *
 *   fromUsd(12.5, eur)                 → 11.5 (rounded to the currency's minor unit)
 *   toUsd(11.5, eur)                   → 12.5 (2 decimals; for URL params and reporting)
 *   formatMoney(11.5, eur, "de")       → "11,50 €" (Intl.NumberFormat; symbolPosition before/after reorders it)
 *   orderDisplayCurrency(order)        → the snapshot currency of a placed order
 *
 * Client components use `useMoney()` (src/components/settings/CurrencyProvider.tsx);
 * server code uses `getCurrencyContext(locale)` / `getMoney(locale)` (src/lib/currency.ts).
 * This module and those two are the only places that format money: never toFixed,
 * toLocaleString or a hand-built "$" string.
 */
import { DEFAULT_CURRENCY } from "@/config/site";

export type CurrencySymbolPosition = "auto" | "before" | "after";

export interface DisplayCurrency {
  /** ISO 4217, upper case. */
  code: string;
  /** Units of `code` per 1 USD (1 for USD). */
  rate: number;
  symbolPosition: CurrencySymbolPosition;
  /** Minor-unit digits of the currency (Intl: 2 for EUR/RUB/BDT, 0 for JPY). */
  fractionDigits: number;
}

const fractionDigitsCache = new Map<string, number>();

/** Minor-unit digits Intl uses for `code` (2 when Intl does not know the code). */
export function currencyFractionDigits(code: string): number {
  const upper = code.toUpperCase();
  const cached = fractionDigitsCache.get(upper);
  if (cached !== undefined) return cached;
  let digits = 2;
  try {
    digits = new Intl.NumberFormat("en", { style: "currency", currency: upper }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    digits = 2;
  }
  fractionDigitsCache.set(upper, digits);
  return digits;
}

/** True for a syntactically valid ISO 4217 code that Intl can format. */
export function isSupportedCurrencyCode(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try {
    new Intl.NumberFormat("en", { style: "currency", currency: code });
    return true;
  } catch {
    return false;
  }
}

export function displayCurrency(code: string, rate: number, symbolPosition: CurrencySymbolPosition = "auto"): DisplayCurrency {
  const upper = code.toUpperCase();
  return { code: upper, rate: upper === DEFAULT_CURRENCY ? 1 : rate, symbolPosition, fractionDigits: currencyFractionDigits(upper) };
}

/** The base currency (USD, rate 1). */
export const BASE_DISPLAY_CURRENCY: DisplayCurrency = displayCurrency(DEFAULT_CURRENCY, 1);

/** Rounds half away from zero to `fractionDigits` decimals (money amounts). */
export function roundMoney(amount: number, fractionDigits = 2): number {
  const factor = 10 ** fractionDigits;
  // 15 significant digits drop binary noise such as 1.005 * 100 = 100.49999999999999 without
  // moving exact large amounts (a relative epsilon added whole minor units above ~5,000,000).
  const scaled = Number((Math.abs(amount) * factor).toPrecision(15));
  const rounded = Math.round(scaled) / factor;
  return amount < 0 ? -rounded : rounded;
}

/** A USD amount in the display currency, rounded to its minor unit. */
export function fromUsd(amountUsd: number, currency: DisplayCurrency): number {
  return roundMoney(currency.rate === 1 ? amountUsd : amountUsd * currency.rate, currency.fractionDigits);
}

/** A display-currency amount back in USD (2 decimals) — URL params, reporting. */
export function toUsd(amount: number, currency: DisplayCurrency): number {
  return roundMoney(currency.rate === 1 ? amount : amount / currency.rate, 2);
}

/** Amount in the currency's integer minor units (payment providers). */
export function toMinorUnits(amount: number, currency: Pick<DisplayCurrency, "fractionDigits">): number {
  return Math.round(roundMoney(amount, currency.fractionDigits) * 10 ** currency.fractionDigits);
}

const formatterCache = new Map<string, Intl.NumberFormat>();

function formatterFor(locale: string, code: string, fractionDigits: number | undefined): Intl.NumberFormat {
  const key = `${locale}|${code}|${fractionDigits ?? ""}`;
  let formatter = formatterCache.get(key);
  if (!formatter) {
    const options: Intl.NumberFormatOptions = { style: "currency", currency: code };
    if (fractionDigits !== undefined) {
      options.minimumFractionDigits = fractionDigits;
      options.maximumFractionDigits = fractionDigits;
    }
    formatter = new Intl.NumberFormat(locale, options);
    formatterCache.set(key, formatter);
  }
  return formatter;
}

/** Spaces and bidi marks Intl puts around the currency symbol. */
const SEPARATOR_CODES = new Set([0x20, 0xa0, 0x202f, 0x200e, 0x200f, 0x61c]);
const isSeparator = (text: string): boolean => [...text].every((char) => SEPARATOR_CODES.has(char.codePointAt(0) ?? 0));
const NBSP = String.fromCharCode(0xa0);

export interface FormatMoneyOptions {
  /** Drop the minor unit when the amount is whole (e.g. "€12" in compact chips). */
  trimWholeFraction?: boolean;
}

/**
 * Formats an amount that is ALREADY in `currency` (convert USD with fromUsd first)
 * with Intl.NumberFormat for `locale`. symbolPosition "auto" keeps Intl's
 * placement; "before" / "after" move the symbol (after: separated by a no-break space).
 */
export function formatMoney(
  amount: number,
  currency: Pick<DisplayCurrency, "code" | "symbolPosition" | "fractionDigits">,
  locale: string,
  options: FormatMoneyOptions = {},
): string {
  const whole = options.trimWholeFraction === true && Number.isInteger(roundMoney(amount, currency.fractionDigits));
  const formatter = formatterFor(locale, currency.code, whole ? 0 : undefined);
  if (currency.symbolPosition === "auto") return formatter.format(amount);
  const parts = formatter.formatToParts(amount);
  let symbol = "";
  let sign = "";
  let number = "";
  for (const part of parts) {
    if (part.type === "currency") symbol += part.value;
    else if (part.type === "minusSign" || part.type === "plusSign") sign += part.value;
    else if (part.type === "literal" && isSeparator(part.value)) continue;
    else number += part.value;
  }
  return currency.symbolPosition === "before" ? `${sign}${symbol}${number}` : `${sign}${number}${NBSP}${symbol}`;
}

/** The snapshot currency of a placed order (amounts on the order are already in it). */
export function orderDisplayCurrency(
  order: { currency: string; exchangeRate?: number | null },
  symbolPosition: CurrencySymbolPosition = "auto",
): DisplayCurrency {
  return displayCurrency(order.currency, order.exchangeRate ?? 1, symbolPosition);
}
