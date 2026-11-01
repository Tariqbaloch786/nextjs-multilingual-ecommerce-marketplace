/**
 * Store-wide demo data for the seed (Phase 6.1):
 *   - display currencies (SEED_CURRENCIES: manual rates per 1 USD, symbol
 *     position "auto", no delivery overrides) and the storefront locale →
 *     currency mapping (SEED_LOCALE_CURRENCIES);
 *   - the StoreProfile singleton with the English store name = STORE_NAME.
 *     Other locales get no row, so they fall back to English (the Translations
 *     page lists them as missing); the NEEDS_REVIEW "store" target adds a
 *     flagged row later (prisma/seed/admin.ts).
 *
 * Runs before the shopper data: historical orders snapshot the currency of
 * their locale (Order.currency / exchangeRate) through the real loader
 * (loadCurrencyData + currencyContextFrom in src/lib/currency.ts), so the seed
 * prices them exactly like placeOrder.
 */
import { LOCALE_CODES, STORE_NAME, type LocaleCode } from "../../src/config/site";
import { loadCurrencyData, type CurrencyData } from "../../src/lib/currency";
import { toDbLocale } from "../../src/lib/i18n-db";
import { prisma } from "../../src/lib/prisma";
import { SEED_CURRENCIES, SEED_LOCALE_CURRENCIES } from "./data";

export interface StoreSeedSummary {
  currencies: number;
  mappings: number;
  storeProfileId: number;
  /** Currencies + mapping as the storefront reads them. */
  currencyData: CurrencyData;
}

/** Fixed timestamp so the seeded rows are reproducible ("rates entered at the seed's BASE_DATE"). */
export async function seedStoreData(baseDate: number): Promise<StoreSeedSummary> {
  const updatedAt = new Date(baseDate);
  await prisma.currency.createMany({
    data: SEED_CURRENCIES.map((currency) => ({ code: currency.code, symbolPosition: "auto" as const, rate: currency.rate.toString(), updatedAt })),
  });
  await prisma.localeCurrency.createMany({
    data: LOCALE_CODES.map((locale: LocaleCode) => ({ locale: toDbLocale(locale), currencyCode: SEED_LOCALE_CURRENCIES[locale], updatedAt })),
  });
  const profile = await prisma.storeProfile.create({
    data: { translations: { create: [{ locale: "en", storeName: STORE_NAME, needsReview: false }] } },
    select: { id: true },
  });

  const currencyData = await loadCurrencyData();
  for (const locale of LOCALE_CODES) {
    if (currencyData.mapping[locale] !== SEED_LOCALE_CURRENCIES[locale]) throw new Error(`currency mapping of ${locale} did not round-trip`);
  }
  return { currencies: SEED_CURRENCIES.length, mappings: LOCALE_CODES.length, storeProfileId: profile.id, currencyData };
}
