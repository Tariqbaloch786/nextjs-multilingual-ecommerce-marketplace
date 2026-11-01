/**
 * Display currencies (server only). Tables: Currency (code, symbolPosition,
 * manual rate per 1 USD, optional delivery overrides) and LocaleCurrency
 * (storefront locale → currency; a missing row means USD).
 *
 *   getCurrencyContext(locale)  cached: the locale's DisplayCurrency + delivery pricing IN that currency
 *   getMoney(locale)            the context plus fromUsd / format / formatUsd bound to the locale
 *   loadCurrencyData()          uncached read (scripts, tests, admin Settings)
 *   revalidateCurrencies()      after any Currency / LocaleCurrency write (also revalidate the shop layout)
 *
 * Delivery pricing per currency: the Currency row's deliveryFee /
 * freeDeliveryThreshold when set, otherwise the USD store settings
 * (getStoreSettings) converted with the rate and rounded to the minor unit.
 * The money rule (computeOrderTotals) always runs in the display currency.
 */
import { unstable_cache, revalidateTag } from "next/cache";
import { cache } from "react";
import { DEFAULT_CURRENCY, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { fromDbLocale } from "@/lib/i18n-db";
import {
  BASE_DISPLAY_CURRENCY,
  displayCurrency,
  formatMoney,
  fromUsd,
  type CurrencySymbolPosition,
  type DisplayCurrency,
  type FormatMoneyOptions,
} from "@/lib/money";
import type { DeliveryPricing } from "@/lib/order-types";
import { prisma } from "@/lib/prisma";
import { getStoreSettings, loadStoreSettings, type StoreSettings } from "@/lib/settings";
import { CACHE_BACKSTOP_SECONDS } from "@/lib/validation/settings";

export const CURRENCY_CACHE_TAG = "currency";

export interface CurrencyRow {
  code: string;
  symbolPosition: CurrencySymbolPosition;
  rate: number;
  deliveryFee: number | null;
  freeDeliveryThreshold: number | null;
  /** ISO date string. */
  updatedAt: string;
}

export interface CurrencyData {
  currencies: CurrencyRow[];
  /** Locale → currency code (only locales with a row). */
  mapping: Partial<Record<LocaleCode, string>>;
}

export interface CurrencyContext {
  locale: LocaleCode;
  currency: DisplayCurrency;
  /** Delivery fee and free-delivery threshold in `currency`. */
  delivery: DeliveryPricing;
}

/** Errors Next throws when unstable_cache / revalidateTag run outside a Next.js server (tsx scripts). */
function isOutsideNextRuntime(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.startsWith("Invariant: incrementalCache missing") || error.message.startsWith("Invariant: static generation store missing"))
  );
}

/** Reads every currency and the locale mapping from the database (no cache). */
export async function loadCurrencyData(): Promise<CurrencyData> {
  const [currencies, mappings] = await Promise.all([
    prisma.currency.findMany({ orderBy: { code: "asc" } }),
    prisma.localeCurrency.findMany({ select: { locale: true, currencyCode: true } }),
  ]);
  const mapping: Partial<Record<LocaleCode, string>> = {};
  for (const row of mappings) mapping[fromDbLocale(row.locale)] = row.currencyCode;
  return {
    currencies: currencies.map((row) => ({
      code: row.code,
      symbolPosition: row.symbolPosition,
      rate: row.code === DEFAULT_CURRENCY ? 1 : Number(row.rate),
      deliveryFee: row.deliveryFee === null ? null : Number(row.deliveryFee),
      freeDeliveryThreshold: row.freeDeliveryThreshold === null ? null : Number(row.freeDeliveryThreshold),
      updatedAt: row.updatedAt.toISOString(),
    })),
    mapping,
  };
}

const loadCached = unstable_cache(loadCurrencyData, ["currency-data", "v1"], { revalidate: CACHE_BACKSTOP_SECONDS, tags: [CURRENCY_CACHE_TAG] });

/** Currencies + mapping, cached across requests until revalidateCurrencies() and memoised per request. */
export const getCurrencyData = cache(async (): Promise<CurrencyData> => {
  try {
    return await loadCached();
  } catch (error) {
    if (isOutsideNextRuntime(error)) return loadCurrencyData();
    throw error;
  }
});

/** Pure: the context of `locale` from already loaded data (USD when unmapped or the currency row is missing). */
export function currencyContextFrom(data: CurrencyData, settings: Pick<StoreSettings, "deliveryFee" | "freeDeliveryThreshold">, locale: LocaleCode): CurrencyContext {
  const code = data.mapping[locale] ?? DEFAULT_CURRENCY;
  const row = data.currencies.find((currency) => currency.code === code);
  // A mapping to a currency without a row (deleted meanwhile) falls back to USD.
  const currency = row ? displayCurrency(row.code, row.rate, row.symbolPosition) : BASE_DISPLAY_CURRENCY;
  return {
    locale,
    currency,
    delivery: {
      deliveryFee: row?.deliveryFee ?? fromUsd(settings.deliveryFee, currency),
      freeDeliveryThreshold: row?.freeDeliveryThreshold ?? fromUsd(settings.freeDeliveryThreshold, currency),
    },
  };
}

/** The display currency and delivery pricing of a storefront locale (cached; see the module comment). */
export const getCurrencyContext = cache(async (locale: LocaleCode): Promise<CurrencyContext> => {
  const [data, settings] = await Promise.all([getCurrencyData(), getStoreSettings()]);
  return currencyContextFrom(data, settings, locale);
});

/** Uncached variant for code that must see the latest rates (tests, scripts). */
export async function loadCurrencyContext(locale: LocaleCode): Promise<CurrencyContext> {
  const [data, settings] = await Promise.all([loadCurrencyData(), loadStoreSettings()]);
  return currencyContextFrom(data, settings, locale);
}

/** Contexts of every locale (admin Settings preview, seed verification). */
export async function getAllCurrencyContexts(): Promise<Record<LocaleCode, CurrencyContext>> {
  const [data, settings] = await Promise.all([getCurrencyData(), getStoreSettings()]);
  return Object.fromEntries(LOCALE_CODES.map((code) => [code, currencyContextFrom(data, settings, code)])) as Record<LocaleCode, CurrencyContext>;
}

export interface Money extends CurrencyContext {
  /** A USD amount in the locale's currency (rounded to its minor unit). */
  fromUsd(amountUsd: number): number;
  /** Formats an amount already in the locale's currency. */
  format(amount: number, options?: FormatMoneyOptions): string;
  /** fromUsd + format. */
  formatUsd(amountUsd: number, options?: FormatMoneyOptions): string;
}

/** Server-side money helpers for `locale` (server components, emails, metadata, JSON-LD). */
export async function getMoney(locale: LocaleCode): Promise<Money> {
  const context = await getCurrencyContext(locale);
  return moneyFor(context);
}

/** Binds the helpers to a context (also usable with loadCurrencyContext in scripts). */
export function moneyFor(context: CurrencyContext): Money {
  const { currency, locale } = context;
  return {
    ...context,
    fromUsd: (amountUsd) => fromUsd(amountUsd, currency),
    format: (amount, options) => formatMoney(amount, currency, locale, options),
    formatUsd: (amountUsd, options) => formatMoney(fromUsd(amountUsd, currency), currency, locale, options),
  };
}

/** Invalidates the cached currency data (no-op outside the Next.js runtime). */
export function revalidateCurrencies(): void {
  try {
    revalidateTag(CURRENCY_CACHE_TAG);
  } catch (error) {
    if (!isOutsideNextRuntime(error)) throw error;
  }
}
