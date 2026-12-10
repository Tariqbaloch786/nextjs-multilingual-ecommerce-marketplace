import { describe, expect, it } from "vitest";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import {
  BASE_DISPLAY_CURRENCY,
  currencyFractionDigits,
  displayCurrency,
  formatMoney,
  fromUsd,
  isSupportedCurrencyCode,
  orderDisplayCurrency,
  roundMoney,
  toMinorUnits,
  toUsd,
  type DisplayCurrency,
} from "@/lib/money";
import { SEED_CURRENCIES, SEED_LOCALE_CURRENCIES } from "../../prisma/seed/data";

/** The demo data's storefront locale → display currency pairs (rate = units per 1 USD). */
const PAIRS: Record<LocaleCode, { code: string; rate: number }> = {
  en: { code: "USD", rate: 1 },
  "pt-BR": { code: "BRL", rate: 5.4 },
  ru: { code: "RUB", rate: 92.5 },
  bn: { code: "BDT", rate: 119.5 },
  es: { code: "EUR", rate: 0.92 },
  "zh-CN": { code: "CNY", rate: 7.2 },
  de: { code: "EUR", rate: 0.92 },
  fr: { code: "EUR", rate: 0.92 },
};

const NBSP = " ";
const NNBSP = " ";

const currencyOf = (locale: LocaleCode, position: DisplayCurrency["symbolPosition"] = "auto"): DisplayCurrency =>
  displayCurrency(PAIRS[locale].code, PAIRS[locale].rate, position);

describe("the eight locale → currency pairs", () => {
  it("match the demo data", () => {
    expect(Object.keys(PAIRS).sort()).toEqual([...LOCALE_CODES].sort());
    for (const locale of LOCALE_CODES) {
      expect(SEED_LOCALE_CURRENCIES[locale]).toBe(PAIRS[locale].code);
      expect(SEED_CURRENCIES.find((currency) => currency.code === PAIRS[locale].code)?.rate).toBe(PAIRS[locale].rate);
    }
  });

  // 1234.50 USD in every display currency, rounded to the minor unit, formatted for the locale (symbol position "auto").
  const expected: Record<LocaleCode, { amount: number; text: string }> = {
    en: { amount: 1234.5, text: "$1,234.50" },
    "pt-BR": { amount: 6666.3, text: `R$${NBSP}6.666,30` },
    ru: { amount: 114191.25, text: `114${NBSP}191,25${NBSP}₽` },
    bn: { amount: 147522.75, text: "১,৪৭,৫২২.৭৫৳" },
    es: { amount: 1135.74, text: `1135,74${NBSP}€` },
    "zh-CN": { amount: 8888.4, text: "¥8,888.40" },
    de: { amount: 1135.74, text: `1.135,74${NBSP}€` },
    fr: { amount: 1135.74, text: `1${NNBSP}135,74${NBSP}€` },
  };

  it.each(LOCALE_CODES)("converts and formats a USD price for %s", (locale) => {
    const currency = currencyOf(locale);
    const amount = fromUsd(1234.5, currency);
    expect(amount).toBe(expected[locale].amount);
    expect(formatMoney(amount, currency, locale)).toBe(expected[locale].text);
  });

  it.each(LOCALE_CODES)("converts back to USD within a cent for %s", (locale) => {
    const currency = currencyOf(locale);
    for (const usd of [0.01, 0.99, 4.99, 19.99, 50, 1234.5, 99_999.99]) {
      expect(Math.abs(toUsd(fromUsd(usd, currency), currency) - usd)).toBeLessThanOrEqual(0.01);
    }
  });

  it("rounds converted prices to the currency's minor unit", () => {
    expect(fromUsd(4.99, currencyOf("ru"))).toBe(461.58); // 461.575
    expect(fromUsd(4.99, currencyOf("de"))).toBe(4.59); // 4.5908
    expect(fromUsd(50, currencyOf("bn"))).toBe(5975);
    expect(fromUsd(19.99, currencyOf("pt-BR"))).toBe(107.95); // 107.946
    expect(fromUsd(0.01, currencyOf("zh-CN"))).toBe(0.07);
    expect(fromUsd(12.345, BASE_DISPLAY_CURRENCY)).toBe(12.35);
  });

  it("keeps the base currency at rate 1 whatever rate is passed", () => {
    expect(displayCurrency("usd", 5)).toEqual({ code: "USD", rate: 1, symbolPosition: "auto", fractionDigits: 2 });
    expect(fromUsd(10, displayCurrency("USD", 92.5))).toBe(10);
  });
});

describe("formatMoney", () => {
  it("moves the symbol for symbolPosition before / after", () => {
    expect(formatMoney(1135.74, currencyOf("de", "before"), "de")).toBe("€1.135,74");
    expect(formatMoney(1135.74, currencyOf("de", "after"), "de")).toBe(`1.135,74${NBSP}€`);
    expect(formatMoney(1234.5, currencyOf("en", "after"), "en")).toBe(`1,234.50${NBSP}$`);
    expect(formatMoney(6666.3, currencyOf("pt-BR", "before"), "pt-BR")).toBe("R$6.666,30");
    expect(formatMoney(147522.75, currencyOf("bn", "before"), "bn")).toBe("৳১,৪৭,৫২২.৭৫");
    expect(formatMoney(114191.25, currencyOf("ru", "before"), "ru")).toBe(`₽114${NBSP}191,25`);
    expect(formatMoney(8888.4, currencyOf("zh-CN", "after"), "zh-CN")).toBe(`8,888.40${NBSP}¥`);
    // "before" on a currency that already leads with its symbol changes nothing.
    expect(formatMoney(1234.5, currencyOf("en", "before"), "en")).toBe("$1,234.50");
  });

  it("keeps the sign in front of the symbol", () => {
    expect(formatMoney(-1234.5, currencyOf("en"), "en")).toBe("-$1,234.50");
    expect(formatMoney(-1135.74, currencyOf("de", "before"), "de")).toBe("-€1.135,74");
    expect(formatMoney(-1234.5, currencyOf("en", "after"), "en")).toBe(`-1,234.50${NBSP}$`);
  });

  it("drops the minor unit of whole amounts only on request", () => {
    expect(formatMoney(54, currencyOf("pt-BR"), "pt-BR", { trimWholeFraction: true })).toBe(`R$${NBSP}54`);
    expect(formatMoney(925, currencyOf("ru"), "ru", { trimWholeFraction: true })).toBe(`925${NBSP}₽`);
    expect(formatMoney(9.2, currencyOf("de"), "de", { trimWholeFraction: true })).toBe(`9,20${NBSP}€`);
    expect(formatMoney(10, currencyOf("en"), "en")).toBe("$10.00");
    expect(formatMoney(0, currencyOf("de"), "de")).toBe(`0,00${NBSP}€`);
  });

  it("formats large amounts exactly", () => {
    expect(formatMoney(1_234_567_890.5, BASE_DISPLAY_CURRENCY, "en")).toBe("$1,234,567,890.50");
    const bdt = currencyOf("bn");
    const amount = fromUsd(9_999_999.99, bdt);
    expect(amount).toBe(1_194_999_998.81);
    expect(formatMoney(amount, bdt, "bn")).toBe("১,১৯,৪৯,৯৯,৯৯৮.৮১৳");
    expect(formatMoney(amount, bdt, "en")).toBe(`BDT${NBSP}1,194,999,998.81`);
  });

  it("formats an order in its snapshot currency", () => {
    const currency = orderDisplayCurrency({ currency: "EUR", exchangeRate: 0.92 });
    expect(currency).toEqual({ code: "EUR", rate: 0.92, symbolPosition: "auto", fractionDigits: 2 });
    expect(formatMoney(45.9, currency, "fr")).toBe(`45,90${NBSP}€`);
    expect(orderDisplayCurrency({ currency: "USD", exchangeRate: null }).rate).toBe(1);
  });
});

describe("roundMoney", () => {
  it("rounds half away from zero without binary noise", () => {
    expect(roundMoney(1.005)).toBe(1.01);
    expect(roundMoney(2.675)).toBe(2.68);
    expect(roundMoney(0.125)).toBe(0.13);
    expect(roundMoney(-1.005)).toBe(-1.01);
    expect(roundMoney(1.0049999)).toBe(1);
    expect(roundMoney(12.5, 0)).toBe(13);
  });

  it("does not move exact large amounts", () => {
    expect(roundMoney(5_000_000.015)).toBe(5_000_000.02);
    expect(roundMoney(123_456_789.125)).toBe(123_456_789.13);
    expect(roundMoney(999_999_999_999.99)).toBe(999_999_999_999.99);
    expect(roundMoney(7_777_777.77)).toBe(7_777_777.77);
  });
});

describe("minor units and currency codes", () => {
  it("reads the minor-unit digits from Intl", () => {
    expect(currencyFractionDigits("USD")).toBe(2);
    expect(currencyFractionDigits("bdt")).toBe(2);
    expect(currencyFractionDigits("JPY")).toBe(0);
    expect(currencyFractionDigits("KWD")).toBe(3);
  });

  it("converts to integer minor units", () => {
    expect(toMinorUnits(11.5, currencyOf("de"))).toBe(1150);
    expect(toMinorUnits(461.575, currencyOf("ru"))).toBe(46158);
    expect(toMinorUnits(0.1 + 0.2, BASE_DISPLAY_CURRENCY)).toBe(30);
    const jpy = displayCurrency("JPY", 150.5);
    expect(fromUsd(12.34, jpy)).toBe(1857);
    expect(toMinorUnits(1857, jpy)).toBe(1857);
    expect(formatMoney(1857, jpy, "en")).toBe("¥1,857");
  });

  it("accepts only upper-case three-letter codes Intl can format", () => {
    expect(isSupportedCurrencyCode("EUR")).toBe(true);
    expect(isSupportedCurrencyCode("eur")).toBe(false);
    expect(isSupportedCurrencyCode("EURO")).toBe(false);
    expect(isSupportedCurrencyCode("E1R")).toBe(false);
  });
});
