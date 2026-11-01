/**
 * Promo-code validation and discount math (server only).
 *
 *   PERCENT       → eligibleSubtotal × value / 100, rounded to the currency's minor unit
 *   FIXED         → min(value converted to the currency, eligibleSubtotal)
 *   FREE_SHIPPING → no goods discount; waives the delivery fee
 *
 * A promo with `categoryId` applies only to products in that category's
 * subtree; `minTotal` is compared with the ELIGIBLE subtotal. Codes are stored
 * upper-case and matched case-insensitively. Usage limits are re-checked
 * atomically when the order is placed (src/lib/orders.ts).
 *
 * Currency (Phase 6.1): the line prices are in the checkout's display currency
 * (`currency`, default USD); FIXED values and minTotal are stored in USD and
 * converted with fromUsd at the same rate (rounded to the minor unit); PERCENT
 * applies as is. Every amount of the quote (discount, eligibleSubtotal, the
 * minTotal of a "min_total" error) is in `currency`. With USD the result is
 * identical to Phase 6.
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { BASE_DISPLAY_CURRENCY, fromUsd, type DisplayCurrency } from "@/lib/money";
import { prisma } from "@/lib/prisma";

export type PromoError = "not_found" | "inactive" | "not_started" | "expired" | "usage_limit" | "min_total" | "not_applicable";

export interface PromoQuote {
  /** Canonical (upper-case) code. */
  code: string;
  type: "PERCENT" | "FIXED" | "FREE_SHIPPING";
  /** Discount on the goods, in the order currency (0 for FREE_SHIPPING). */
  discount: number;
  freeShipping: boolean;
  /** Sum of price × quantity over the lines the promo applies to. */
  eligibleSubtotal: number;
}

export interface PromoLine {
  productId: number;
  /** Unit price the shopper pays, in the quote's currency (from the database, never the client). */
  price: number;
  quantity: number;
}

export type PromoQuoteResult = { ok: true; quote: PromoQuote } | { ok: false; error: PromoError; minTotal?: number };

/** Prisma client or interactive-transaction client. */
export type PromoDb = PrismaClient | Prisma.TransactionClient;

export const MAX_PROMO_CODE_LENGTH = 40;

/** Rounds to the currency's minor unit (2 decimals = the Phase 6 round2). */
const roundIn = (value: number, currency: DisplayCurrency): number => {
  const factor = 10 ** currency.fractionDigits;
  return Math.round(value * factor) / factor;
};

/** Trims and upper-cases a code; returns null when it cannot be a valid code. */
export function normalizePromoCode(code: string): string | null {
  const normalized = code.trim().toUpperCase();
  return normalized.length > 0 && normalized.length <= MAX_PROMO_CODE_LENGTH ? normalized : null;
}

/** `categoryId` plus every descendant (active or not: the product's placement is what counts). */
async function categorySubtreeIds(db: PromoDb, categoryId: number): Promise<Set<number>> {
  const rows = await db.category.findMany({ select: { id: true, parentId: true } });
  const childrenOf = new Map<number, number[]>();
  for (const row of rows) {
    if (row.parentId === null) continue;
    const list = childrenOf.get(row.parentId) ?? [];
    list.push(row.id);
    childrenOf.set(row.parentId, list);
  }
  const result = new Set<number>();
  const queue = [categoryId];
  while (queue.length > 0) {
    const id = queue.shift() as number;
    if (result.has(id)) continue;
    result.add(id);
    queue.push(...(childrenOf.get(id) ?? []));
  }
  return result;
}

/**
 * Same as `quotePromo`, but runs on the given client (use the transaction
 * client inside placeOrder) and also returns the promo id on success.
 */
export async function quotePromoWith(
  db: PromoDb,
  code: string,
  lines: readonly PromoLine[],
  now: Date = new Date(),
  currency: DisplayCurrency = BASE_DISPLAY_CURRENCY,
): Promise<{ ok: true; quote: PromoQuote; promoId: number } | { ok: false; error: PromoError; minTotal?: number }> {
  const normalized = normalizePromoCode(code);
  if (!normalized) return { ok: false, error: "not_found" };
  const promo = await db.promo.findUnique({ where: { code: normalized } });
  if (!promo || promo.code.toUpperCase() !== normalized) return { ok: false, error: "not_found" };
  if (!promo.isActive) return { ok: false, error: "inactive" };
  if (promo.startsAt && promo.startsAt.getTime() > now.getTime()) return { ok: false, error: "not_started" };
  if (promo.endsAt && promo.endsAt.getTime() < now.getTime()) return { ok: false, error: "expired" };
  if (promo.usageLimit !== null && promo.usedCount >= promo.usageLimit) return { ok: false, error: "usage_limit" };

  const valid = lines.filter((line) => line.quantity > 0 && line.price >= 0);
  let eligible = valid;
  if (promo.categoryId !== null) {
    const subtree = await categorySubtreeIds(db, promo.categoryId);
    const productIds = [...new Set(valid.map((line) => line.productId))];
    const products =
      productIds.length > 0
        ? await db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, categoryId: true } })
        : [];
    const inScope = new Set(products.filter((product) => subtree.has(product.categoryId)).map((product) => product.id));
    eligible = valid.filter((line) => inScope.has(line.productId));
  }
  const eligibleSubtotal = roundIn(eligible.reduce((sum, line) => sum + line.price * line.quantity, 0), currency);
  if (eligibleSubtotal <= 0) return { ok: false, error: "not_applicable" };

  // minTotal and FIXED values are stored in USD: compare and discount in the quote's currency.
  const minTotal = promo.minTotal === null ? null : fromUsd(Number(promo.minTotal), currency);
  if (minTotal !== null && eligibleSubtotal < minTotal) return { ok: false, error: "min_total", minTotal };

  const value = Number(promo.value);
  let discount = 0;
  if (promo.type === "PERCENT") discount = roundIn((eligibleSubtotal * Math.min(100, Math.max(0, value))) / 100, currency);
  else if (promo.type === "FIXED") discount = roundIn(Math.min(Math.max(0, fromUsd(value, currency)), eligibleSubtotal), currency);

  return {
    ok: true,
    promoId: promo.id,
    quote: {
      code: promo.code,
      type: promo.type,
      discount,
      freeShipping: promo.type === "FREE_SHIPPING",
      eligibleSubtotal,
    },
  };
}

/**
 * Validates `code` against cart lines (prices in `currency`) and computes the
 * discount. Expected failures come back as `{ ok: false, error }` (with
 * `minTotal` in `currency` for "min_total"); nothing is written.
 */
export async function quotePromo(
  code: string,
  lines: readonly PromoLine[],
  now: Date = new Date(),
  currency: DisplayCurrency = BASE_DISPLAY_CURRENCY,
): Promise<PromoQuoteResult> {
  const result = await quotePromoWith(prisma, code, lines, now, currency);
  return result.ok ? { ok: true, quote: result.quote } : result;
}
