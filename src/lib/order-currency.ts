/**
 * Display currency of PLACED orders (server only).
 *
 * Every money column of an Order and its OrderItems is in the order's snapshot
 * currency (Order.currency at Order.exchangeRate units per USD). Pages, emails
 * and the invoice format those amounts as they are — never converted again —
 * with the symbol position currently configured for that currency in admin
 * Settings (only the presentation follows the setting; the amounts never change):
 *
 *   const currencyOf = await orderCurrencyResolver();
 *   formatMoney(Number(order.total), currencyOf(order), locale);
 *
 * USD equivalent (dashboard, customer totals): amount / exchangeRate (usdEquivalent).
 */
import type { Prisma } from "@prisma/client";
import { getCurrencyData } from "@/lib/currency";
import { orderDisplayCurrency, roundMoney, type CurrencySymbolPosition, type DisplayCurrency } from "@/lib/money";

export interface OrderMoneySnapshot {
  currency: string;
  exchangeRate: Prisma.Decimal | number | string | null;
}

/** The snapshot rate as a number (1 when missing or invalid, e.g. a row from before Phase 6.1). */
export function snapshotRate(order: Pick<OrderMoneySnapshot, "exchangeRate">): number {
  const rate = order.exchangeRate === null ? 1 : Number(order.exchangeRate);
  return Number.isFinite(rate) && rate > 0 ? rate : 1;
}

/** USD equivalent of an amount of the order (2 decimals). */
export function usdEquivalent(amount: number, order: Pick<OrderMoneySnapshot, "exchangeRate">): number {
  return roundMoney(amount / snapshotRate(order), 2);
}

/**
 * A function mapping an order to its DisplayCurrency (snapshot code and rate,
 * the configured symbol position). One cached read of the Currency table per
 * request; falls back to "auto" for a code without a row.
 */
export async function orderCurrencyResolver(): Promise<(order: OrderMoneySnapshot) => DisplayCurrency> {
  let positions = new Map<string, CurrencySymbolPosition>();
  try {
    const data = await getCurrencyData();
    positions = new Map(data.currencies.map((row) => [row.code, row.symbolPosition]));
  } catch (error) {
    // Formatting must never break an order page or email: Intl's placement is a safe default.
    console.warn("[orders] could not read the currency settings; using Intl's symbol placement", error);
  }
  return (order) =>
    orderDisplayCurrency({ currency: order.currency, exchangeRate: snapshotRate(order) }, positions.get(order.currency.toUpperCase()) ?? "auto");
}
