"use client";

import { useLocale } from "next-intl";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { BASE_DISPLAY_CURRENCY, formatMoney, fromUsd, toUsd, type DisplayCurrency, type FormatMoneyOptions } from "@/lib/money";

/**
 * The storefront locale's display currency for client components. The shop
 * layout renders it with `getCurrencyContext(locale).currency` (plain values).
 *
 *   const money = useMoney();
 *   money.formatUsd(product.salePrice)      // "11,50 €" on /de
 *   money.fromUsd(line.price)               // amount in the display currency (money rule input)
 *   money.format(totals.total)              // an amount already in the display currency
 *
 * Amounts of a PLACED order are already in the order's snapshot currency:
 * format them with formatMoney(amount, orderDisplayCurrency(order), locale), not with this hook.
 */
interface MoneyHelpers {
  currency: DisplayCurrency;
  fromUsd(amountUsd: number): number;
  toUsd(amount: number): number;
  format(amount: number, options?: FormatMoneyOptions): string;
  formatUsd(amountUsd: number, options?: FormatMoneyOptions): string;
}

const CurrencyContext = createContext<DisplayCurrency>(BASE_DISPLAY_CURRENCY);

export function CurrencyProvider({ currency, children }: { currency: DisplayCurrency; children: ReactNode }) {
  const value = useMemo<DisplayCurrency>(
    () => ({ code: currency.code, rate: currency.rate, symbolPosition: currency.symbolPosition, fractionDigits: currency.fractionDigits }),
    [currency.code, currency.rate, currency.symbolPosition, currency.fractionDigits],
  );
  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

/** Money helpers for the current storefront locale (USD outside a provider, e.g. in the admin). */
export function useMoney(): MoneyHelpers {
  const currency = useContext(CurrencyContext);
  const locale = useLocale();
  return useMemo<MoneyHelpers>(
    () => ({
      currency,
      fromUsd: (amountUsd) => fromUsd(amountUsd, currency),
      toUsd: (amount) => toUsd(amount, currency),
      format: (amount, options) => formatMoney(amount, currency, locale, options),
      formatUsd: (amountUsd, options) => formatMoney(fromUsd(amountUsd, currency), currency, locale, options),
    }),
    [currency, locale],
  );
}
