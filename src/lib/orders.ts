/**
 * Checkout and orders (server only).
 *
 *   getCheckoutSummary(userId, locale, promoCode?) → lines + totals for the checkout page
 *   placeOrder(userId, input)                      → one transaction: cart → Order (+ items, events),
 *                                                    stock, promo usage, cart cleanup, saved address;
 *                                                    then payment and the confirmation email
 *   confirmOrderPayment(userId, number)            → Stripe: re-check the PaymentIntent (order number,
 *                                                    amount and currency must match), mark PAID
 *   resumeOrderPayment(userId, number)             → Stripe: a fresh clientSecret for an unpaid order
 *   cancelPendingOrderForUser(userId, number)      → the shopper cancels an unpaid order
 *   expireAbandonedCardOrders(now)                 → cancels Stripe orders left unpaid for 30 minutes
 *   stopStripePaymentBeforeManualPayment(orderId)  → admin "mark as paid": the PaymentIntent is cancelled
 *                                                    first (or found paid) so the card cannot be charged too
 *   adjustProductSoldCounts(tx, items, ±1)         → Product.soldCount with placing / cancelling an order
 *   getUserOrders / getUserOrder                   → account pages (plain DTOs)
 *   repeatOrderToCart(userId, number)              → "buy again"
 *
 * Everything is recomputed from the database; client prices are never trusted.
 * Shared shapes (DeliverySnapshot, DTOs, totals) live in src/lib/order-types.ts
 * and are re-exported here.
 *
 * Money (Phase 6.1): prices are stored in USD; the checkout runs the money rule
 * IN THE LOCALE'S DISPLAY CURRENCY (getCurrencyContext(locale)): every unit and
 * list price is converted with fromUsd (rounded to the minor unit) before
 * computeOrderTotals, promo FIXED values / minTotal are converted at the same
 * rate, delivery pricing comes from the context. placeOrder snapshots
 * Order.currency + Order.exchangeRate and stores every money column of the
 * Order and its OrderItems in that currency, and the payment is created for the
 * total in that currency. Cart priceSeen stays in USD (price-change detection).
 * With USD (rate 1) every amount is identical to Phase 6.
 *
 * Releasing an unpaid order (cancel, expiry, a payment that could not start)
 * always goes through releaseUnpaidOrder: NEW + payment PENDING/FAILED →
 * CANCELLED + payment FAILED + OrderEvent(CANCELLED), the variant stock, the
 * units in Product.soldCount and the promo use are given back. It is a
 * conditional update, so two releases
 * (or a release racing a payment confirmation) can never both apply.
 */
import { Prisma, type PaymentStatus } from "@prisma/client";
import { z } from "zod";
import { isLocaleCode, type LocaleCode } from "@/config/site";
import { createUserAddress } from "@/lib/addresses";
import { getSelectedCartLines, lockCartId, MAX_CART_QUANTITY, mergeCartLine, type CheckoutLine } from "@/lib/cart-db";
import { getCurrencyContext } from "@/lib/currency";
import { sendOrderConfirmation } from "@/lib/email/order-confirmation";
import { stripeEnabled } from "@/lib/env";
import { fromDbLocale, pickTranslation, toDbLocale, translationFilter } from "@/lib/i18n-db";
import { fromUsd, type DisplayCurrency } from "@/lib/money";
import { orderCurrencyResolver, snapshotRate } from "@/lib/order-currency";
import {
  ABANDONED_CARD_ORDER_TTL_MINUTES,
  buildOrderTimeline,
  computeOrderTotals,
  DELIVERY_METHODS,
  MAX_OPEN_COD_ORDERS,
  MAX_ORDER_AMOUNT,
  parseDeliverySnapshot,
  PAYMENT_METHODS,
  type CheckoutTotals,
  type DeliveryPricing,
  type DeliverySnapshot,
  type OrderDetailsDto,
  type OrderLineChange,
  type OrderSummaryDto,
} from "@/lib/order-types";
import {
  getPaymentProvider,
  getPaymentProviderById,
  stripeMinorUnits,
  type CreatePaymentResult,
  type PaymentDetails,
  type PaymentProvider,
  type PaymentStatusResult,
} from "@/lib/payments";
import { prisma } from "@/lib/prisma";
import { quotePromo, quotePromoWith, type PromoError, type PromoQuote } from "@/lib/promo";
import {
  addressErrors,
  addressFieldsSchema,
  phoneSchema,
  type AddressFields,
  type AddressFieldsInput,
} from "@/lib/validation/address";

export {
  ABANDONED_CARD_ORDER_TTL_MINUTES,
  buildOrderTimeline,
  computeOrderTotals,
  MAX_OPEN_COD_ORDERS,
  orderPaymentActions,
  parseDeliverySnapshot,
  ORDER_STATUSES,
  ORDER_TIMELINE_STEPS,
} from "@/lib/order-types";
export type {
  CheckoutTotals,
  DeliveryPricing,
  DeliverySnapshot,
  OrderDetailsDto,
  OrderItemDto,
  OrderLineChange,
  OrderStatusCode,
  OrderSummaryDto,
  OrderTimelineStep,
  OrderTotalsDto,
  PaymentMethodCode,
  PaymentStatusCode,
  DeliveryMethodCode,
} from "@/lib/order-types";

type Tx = Prisma.TransactionClient;

/** Courier destination fields as stored in the snapshot / Address row. */
interface CourierFields {
  country: string;
  city: string;
  street: string;
  building: string;
  apartment?: string;
  postalCode: string;
  comment?: string;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;
const MONEY_EPSILON = 0.005;
const TRANSACTION_OPTIONS = { maxWait: 5_000, timeout: 15_000 } as const;

/** Unpaid Stripe orders untouched for this long are cancelled (see expireAbandonedCardOrders). */
export const ABANDONED_CARD_ORDER_TTL_MS = ABANDONED_CARD_ORDER_TTL_MINUTES * 60_000;

/** Payment states of an order that has not been paid (it may still be paid, cancelled or expire). */
const UNPAID: PaymentStatus[] = ["PENDING", "FAILED"];

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const localeSchema = z.custom<LocaleCode>((value) => typeof value === "string" && isLocaleCode(value));

/** Optional trimmed string; "" becomes undefined. */
const optionalEmail = z
  .string()
  .trim()
  .max(191, { error: "tooLong" })
  .optional()
  .transform((value) => (value ? value : undefined))
  .pipe(z.email({ error: "email" }).optional());

/**
 * Zod schema for placeOrder input. Errors on recipient fields use the
 * `addressForm.errors.*` keys (required, tooShort, tooLong, phone) plus "email".
 * The courier address is validated separately with addressFieldsSchema so its
 * failures come back as `address_invalid`.
 */
export const placeOrderInputSchema = z.object({
  locale: localeSchema,
  deliveryMethod: z.enum(DELIVERY_METHODS),
  pickupPointId: z.number().int().positive().optional(),
  addressId: z.number().int().positive().optional(),
  address: z.custom<AddressFieldsInput>((value) => typeof value === "object" && value !== null && !Array.isArray(value)).optional(),
  saveAddress: z.boolean().optional(),
  recipient: z.object({
    name: z.string().trim().min(1, { error: "required" }).min(2, { error: "tooShort" }).max(100, { error: "tooLong" }),
    phone: phoneSchema,
    email: optionalEmail,
  }),
  paymentMethod: z.enum(PAYMENT_METHODS),
  promoCode: z.string().trim().max(40).optional(),
  /** The total the shopper saw, in the display currency; a mismatch with the server total aborts with price_changed. */
  expectedTotal: z.number().finite().nonnegative(),
  /** ISO code of the currency the shopper saw (summary.currency.code); another current currency aborts with price_changed. */
  expectedCurrency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/)
    .transform((value) => value.toUpperCase())
    .optional(),
});

export type PlaceOrderInput = z.input<typeof placeOrderInputSchema>;

export type PlaceOrderError =
  | "invalid_input"
  | "empty_cart"
  | "stock_changed"
  | "price_changed"
  | "promo_invalid"
  | "address_invalid"
  | "pickup_invalid"
  | "payment_failed"
  /** Cash on delivery only: the user already has MAX_OPEN_COD_ORDERS open (NEW) cash orders (see `maxOpenOrders`). */
  | "too_many_open_orders"
  /** Goods at list prices + delivery reach MAX_ORDER_AMOUNT in the display currency (the order columns could not hold it). */
  | "amount_too_large"
  /** Too many attempts by this user in a short time (src/actions/checkout.ts); see `retryAfterSec`. */
  | "rate_limited";

export interface PlaceOrderFailure {
  ok: false;
  error: PlaceOrderError;
  /** promo_invalid: why the code was rejected (minTotal for "min_total"). */
  promoError?: PromoError;
  minTotal?: number;
  /** stock_changed / price_changed: affected lines (price_changed may have none when only delivery or the promo moved). */
  changes?: OrderLineChange[];
  /** price_changed: the current server totals to show and resubmit as expectedTotal. */
  totals?: CheckoutTotals;
  /** price_changed: the display currency (and rate) of `totals` and of the amounts in `changes`. */
  currency?: DisplayCurrency;
  /** invalid_input / address_invalid: field → error key (`addressForm.errors.*`, recipient fields prefixed "recipient."). */
  fieldErrors?: Record<string, string>;
  /** too_many_open_orders: the limit (MAX_OPEN_COD_ORDERS). */
  maxOpenOrders?: number;
  /** rate_limited: seconds until the next attempt is accepted. */
  retryAfterSec?: number;
}

export type PlaceOrderResult =
  | { ok: true; number: string; payment: { status: "paid" | "pending" | "requires_action"; clientSecret?: string } }
  | PlaceOrderFailure;

/** Messages of placeOrderInputSchema that are `addressForm.errors.*` keys; anything else becomes "invalid". */
const FIELD_ERROR_KEYS: ReadonlySet<string> = new Set(["required", "tooShort", "tooLong", "phone", "postalCode", "country", "email", "invalid"]);

/** Dotted field path → first error key (e.g. { "recipient.phone": "phone" }); Zod's own messages become "invalid". */
export function zodFieldErrors(error: z.ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = issue.path.map(String).join(".");
    if (field && !fieldErrors[field]) fieldErrors[field] = FIELD_ERROR_KEYS.has(issue.message) ? issue.message : "invalid";
  }
  return fieldErrors;
}

/** Result of the applyPromo server action (src/actions/checkout.ts): amounts (discount, totals, minTotal) in `currency`, the checkout's display currency. */
export type ApplyPromoResult =
  | { ok: true; quote: PromoQuote; totals: CheckoutTotals; currency: DisplayCurrency }
  | { ok: false; error: "promo_invalid"; promoError: PromoError; minTotal?: number; currency?: DisplayCurrency }
  | { ok: false; error: "empty_cart" | "invalid_input" | "auth_required" }
  | { ok: false; error: "rate_limited"; retryAfterSec: number };

/** Thrown inside the order transaction to roll it back with an expected failure. */
class PlaceOrderAbort extends Error {
  constructor(readonly failure: PlaceOrderFailure) {
    super(failure.error);
    this.name = "PlaceOrderAbort";
  }
}

const abort = (failure: Omit<PlaceOrderFailure, "ok">): PlaceOrderAbort => new PlaceOrderAbort({ ok: false, ...failure });

// ---------------------------------------------------------------------------
// Locks
// ---------------------------------------------------------------------------

/**
 * Locks the user's row until the transaction ends. placeOrder, the guest
 * merge (src/lib/cart-sync.ts) and every address-book write
 * (src/lib/addresses.ts) take it first, so they are serialised per user.
 * Returns false when the user does not exist.
 */
async function lockUserRow(tx: Tx, userId: number): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
  return rows.length > 0;
}

/** Locks the user's selected cart lines and returns their ids (ascending). */
async function lockSelectedCartItemIds(tx: Tx, userId: number): Promise<number[]> {
  const rows = await tx.$queryRaw<{ id: number }[]>`SELECT ci.id AS id
    FROM CartItem ci INNER JOIN Cart c ON c.id = ci.cartId
    WHERE c.userId = ${userId} AND ci.selected = 1
    ORDER BY ci.id
    FOR UPDATE`;
  return rows.map((row) => Number(row.id));
}

// ---------------------------------------------------------------------------
// Cart resolution inside the transaction (current prices and stock, order locale)
// ---------------------------------------------------------------------------

const orderProductInclude = (locale: LocaleCode) =>
  ({
    translations: { where: translationFilter(locale) },
    brand: { include: { translations: { where: translationFilter(locale) } } },
    seller: { include: { translations: { where: translationFilter(locale) } } },
    images: { orderBy: { sortOrder: "asc" as const }, take: 1 },
    variants: {
      orderBy: { id: "asc" as const },
      include: {
        colorValue: { include: { translations: { where: translationFilter(locale) } } },
        sizeValue: {
          include: {
            translations: { where: translationFilter(locale) },
            attribute: { include: { translations: { where: translationFilter(locale) } } },
          },
        },
        images: { orderBy: { sortOrder: "asc" as const }, take: 1 },
      },
    },
  }) satisfies Prisma.ProductInclude;

type OrderProductRow = Prisma.ProductGetPayload<{ include: ReturnType<typeof orderProductInclude> }>;

interface ResolvedLine {
  cartItemId: number;
  productId: number;
  /** The cart's variantId (null = no variant chosen). */
  cartVariantId: number | null;
  /** Variant actually sold (the cart's, or the default one for null). */
  variantId: number | null;
  quantity: number;
  available: boolean;
  stock: number;
  price: number;
  basePrice: number;
  priceSeen: number | null;
  name: string;
  brand: string | null;
  variantLabel: string | null;
  image: string | null;
  seller: string | null;
}

/** "<color> · <second-axis name>: <value>" (missing parts omitted); null when the product's variants do not differ. */
function variantLabel(row: OrderProductRow, variant: OrderProductRow["variants"][number], locale: LocaleCode): string | null {
  const combos = new Set(row.variants.map((v) => `${v.colorValueId ?? 0}:${v.sizeValueId ?? 0}`));
  if (combos.size <= 1) return null;
  const parts: string[] = [];
  if (variant.colorValue) {
    parts.push(pickTranslation(variant.colorValue.translations, locale)?.value ?? variant.colorValue.key);
  }
  if (variant.sizeValue) {
    const axis = pickTranslation(variant.sizeValue.attribute.translations, locale)?.name ?? variant.sizeValue.attribute.key;
    const value = pickTranslation(variant.sizeValue.translations, locale)?.value ?? variant.sizeValue.key;
    parts.push(`${axis}: ${value}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** The user's selected cart lines (only `ids` when given, e.g. the rows locked by placeOrder). */
async function resolveSelectedCart(tx: Tx, userId: number, locale: LocaleCode, ids?: readonly number[]): Promise<ResolvedLine[]> {
  const cart = await tx.cart.findUnique({
    where: { userId },
    select: {
      items: {
        where: { selected: true, ...(ids ? { id: { in: [...ids] } } : {}) },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
    },
  });
  const items = cart?.items ?? [];
  if (items.length === 0) return [];
  const rows = await tx.product.findMany({
    where: { id: { in: [...new Set(items.map((item) => item.productId))] } },
    include: orderProductInclude(locale),
  });
  const byId = new Map(rows.map((row) => [row.id, row]));

  return items.map((item) => {
    const row = byId.get(item.productId);
    const t = row ? pickTranslation(row.translations, locale) : undefined;
    const variant = row
      ? item.variantId === null
        ? (row.variants.find((v) => v.stock > 0) ?? row.variants[0])
        : row.variants.find((v) => v.id === item.variantId)
      : undefined;
    const salePrice = row ? Number(row.salePrice) : 0;
    const price = variant ? Number(variant.price) : salePrice;
    // Same strike-through rule as getCartLines: keep the product's discount ratio for the variant.
    const basePrice = row && salePrice > 0 ? Math.max(price, round2((Number(row.basePrice) * price) / salePrice)) : price;
    return {
      cartItemId: item.id,
      productId: item.productId,
      cartVariantId: item.variantId,
      variantId: variant?.id ?? null,
      quantity: item.quantity,
      available: Boolean(row?.isActive && t && variant),
      stock: variant?.stock ?? 0,
      price,
      basePrice,
      priceSeen: item.priceSeen === null ? null : Number(item.priceSeen),
      name: t?.name ?? "",
      brand: row?.brand ? (pickTranslation(row.brand.translations, locale)?.name ?? null) : null,
      variantLabel: row && variant ? variantLabel(row, variant, locale) : null,
      image: variant?.images[0]?.url ?? row?.images[0]?.url ?? null,
      seller: row ? (pickTranslation(row.seller.translations, locale)?.name ?? null) : null,
    };
  });
}

/** Lines that cannot be fulfilled: gone, inactive, or more units than the variant has (summed per variant). */
function stockChanges(lines: readonly ResolvedLine[]): OrderLineChange[] {
  const demand = new Map<number, number>();
  for (const line of lines) {
    if (line.available && line.variantId !== null) demand.set(line.variantId, (demand.get(line.variantId) ?? 0) + line.quantity);
  }
  return lines.flatMap((line) => {
    const short = !line.available || line.variantId === null || (demand.get(line.variantId) ?? 0) > line.stock;
    return short
      ? [{ productId: line.productId, variantId: line.cartVariantId, name: line.name, kind: "stock" as const, available: line.available ? Math.max(0, line.stock) : 0 }]
      : [];
  });
}

/** Lines whose USD price moved since the shopper saw it (priceSeen); old and new price reported in `currency`. */
function priceChanges(lines: readonly ResolvedLine[], currency: DisplayCurrency): OrderLineChange[] {
  return lines.flatMap((line) =>
    line.priceSeen !== null && Math.abs(line.priceSeen - line.price) > MONEY_EPSILON
      ? [
          {
            productId: line.productId,
            variantId: line.cartVariantId,
            name: line.name,
            kind: "price" as const,
            oldPrice: fromUsd(line.priceSeen, currency),
            newPrice: fromUsd(line.price, currency),
          },
        ]
      : [],
  );
}

/** A line with its USD unit and list price converted to `currency` (fromUsd: rounded to the minor unit). */
function inCurrency<T extends { price: number; basePrice: number }>(line: T, currency: DisplayCurrency): T {
  return { ...line, price: fromUsd(line.price, currency), basePrice: fromUsd(line.basePrice, currency) };
}

// ---------------------------------------------------------------------------
// Checkout summary (page + promo preview)
// ---------------------------------------------------------------------------

export interface CheckoutSummary {
  /**
   * The checkout locale's display currency with the rate the amounts were
   * converted at. EVERY amount of the summary is in it: line prices (and
   * priceSeen), totals, the promo quote, minTotal, the old / new prices of the
   * issues and `delivery`. Format with formatMoney(amount, summary.currency, locale).
   */
  currency: DisplayCurrency;
  /** Selected, available lines with current prices in `locale`, converted to `currency`. */
  lines: CheckoutLine[];
  totals: CheckoutTotals;
  promo: PromoQuote | null;
  /** Set when `promoCode` was given but rejected. */
  promoError?: PromoError;
  minTotal?: number;
  /** Lines with more units than in stock, and lines whose price moved since the shopper saw it. */
  issues: OrderLineChange[];
  /**
   * Delivery pricing `totals` were computed with (admin Settings, in `currency`).
   * The checkout preview recomputes with exactly these values, so preview and
   * server agree even when the settings change while the page is open.
   */
  delivery: DeliveryPricing;
}

/**
 * Everything the checkout page needs for the user's selected cart lines, in
 * the display currency of `locale` (see the module comment). The client
 * preview, computeOrderTotals(summary.lines, promo, summary.currency.code,
 * summary.delivery), equals `totals` exactly, and placeOrder computes the same
 * numbers while the rates and settings are unchanged.
 */
export async function getCheckoutSummary(userId: number, locale: LocaleCode, promoCode?: string): Promise<CheckoutSummary> {
  const [{ lines: usdLines, unavailable }, context] = await Promise.all([getSelectedCartLines(userId, locale), getCurrencyContext(locale)]);
  const { currency, delivery } = context;
  const lines: CheckoutLine[] = usdLines.map((line) => ({
    ...inCurrency(line, currency),
    priceSeen: line.priceSeen === null ? null : fromUsd(line.priceSeen, currency),
  }));
  let promo: PromoQuote | null = null;
  let promoError: PromoError | undefined;
  let minTotal: number | undefined;
  if (promoCode && promoCode.trim() !== "" && lines.length > 0) {
    const result = await quotePromo(promoCode, lines, new Date(), currency);
    if (result.ok) promo = result.quote;
    else {
      promoError = result.error;
      minTotal = result.minTotal;
    }
  }
  const issues: OrderLineChange[] = unavailable.map((line) => ({
    productId: line.productId,
    variantId: line.variantId,
    name: line.name,
    kind: "stock" as const,
    available: 0,
  }));
  for (const line of usdLines) {
    if (line.quantity > line.stock) {
      issues.push({ productId: line.productId, variantId: line.variantId, name: line.name, kind: "stock", available: Math.max(0, line.stock) });
    }
    // Detected on the USD prices (priceSeen is USD); shown in the display currency.
    if (line.priceSeen !== null && Math.abs(line.priceSeen - line.price) > MONEY_EPSILON) {
      issues.push({
        productId: line.productId,
        variantId: line.variantId,
        name: line.name,
        kind: "price",
        oldPrice: fromUsd(line.priceSeen, currency),
        newPrice: fromUsd(line.price, currency),
      });
    }
  }
  return {
    currency,
    lines,
    totals: computeOrderTotals(lines, promo, currency.code, delivery),
    promo,
    ...(promoError ? { promoError, ...(minTotal !== undefined ? { minTotal } : {}) } : {}),
    issues,
    delivery,
  };
}

// ---------------------------------------------------------------------------
// Order state helpers
// ---------------------------------------------------------------------------

/** "YYYY-NNNNNN": the UTC year of the order and its per-year sequence, zero-padded to six digits. */
export function formatOrderNumber(year: number, sequence: number): string {
  return `${year}-${String(sequence).padStart(6, "0")}`;
}

/** The per-year sequence of an order number of `year` ("2026-000042" → 42); 0 when it is not one. */
export function orderNumberSequence(number: string, year: number): number {
  const prefix = `${year}-`;
  if (!number.startsWith(prefix)) return 0;
  return Number.parseInt(number.slice(prefix.length), 10) || 0;
}

/**
 * Next "YYYY-NNNNNN" from OrderSequence (atomic upsert; the row stays locked until commit).
 * Exported for the database tests, which call it inside a transaction they roll back.
 */
export async function nextOrderNumber(tx: Tx, now: Date): Promise<string> {
  const year = now.getUTCFullYear();
  const format = (value: number) => formatOrderNumber(year, value);
  await tx.$executeRaw`INSERT INTO OrderSequence (year, last) VALUES (${year}, 1) ON DUPLICATE KEY UPDATE last = last + 1`;
  const sequence = await tx.orderSequence.findUniqueOrThrow({ where: { year } });
  let number = format(sequence.last);
  // Orders inserted without the sequence (imports, seeds) must never collide.
  if (await tx.order.findUnique({ where: { number }, select: { id: true } })) {
    const latest = await tx.order.findFirst({
      where: { number: { startsWith: `${year}-` } },
      orderBy: { number: "desc" },
      select: { number: true },
    });
    const highest = latest ? orderNumberSequence(latest.number, year) : 0;
    const next = Math.max(sequence.last, highest) + 1;
    await tx.orderSequence.update({ where: { year }, data: { last: next } });
    number = format(next);
  }
  return number;
}

/** A timestamp strictly after the order's latest event (events must be strictly increasing). */
async function nextEventTime(tx: Tx, orderId: number, now: Date): Promise<Date> {
  const last = await tx.orderEvent.findFirst({ where: { orderId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { createdAt: true } });
  return last && last.createdAt.getTime() >= now.getTime() ? new Date(last.createdAt.getTime() + 1) : now;
}

/** Card payment confirmed: NEW → PAID with an OrderEvent. Idempotent; returns false when nothing changed. */
async function markOrderPaid(orderId: number, reference: string | null): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const at = await nextEventTime(tx, orderId, new Date());
    const updated = await tx.order.updateMany({
      where: { id: orderId, status: "NEW", paymentStatus: { not: "PAID" } },
      data: { status: "PAID", paymentStatus: "PAID", paidAt: at, ...(reference ? { paymentRef: reference } : {}) },
    });
    if (updated.count === 0) return false;
    await tx.orderEvent.create({ data: { orderId, status: "PAID", createdAt: at } });
    return true;
  }, TRANSACTION_OPTIONS);
}

async function markPaidAndNotify(orderId: number, reference: string | null): Promise<void> {
  if (await markOrderPaid(orderId, reference)) await sendOrderConfirmation(orderId);
}

const isRetryableTransactionError = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2028");

/**
 * Product.soldCount follows the orders: +units when an order is placed (placeOrder), −units
 * when an order is cancelled and its stock goes back (releaseUnpaidOrder, the admin's
 * cancellation in src/lib/admin/orders.ts), never below 0. Call it inside the transaction that
 * places / cancels the order, after the variant stock updates (one lock order: variants, then
 * products, ascending ids). Raw UPDATEs so Product.updatedAt — the product editor's optimistic
 * concurrency token — is not bumped (Prisma only sets @updatedAt on its own updates).
 */
export async function adjustProductSoldCounts(tx: Tx, items: readonly { productId: number; quantity: number }[], direction: 1 | -1): Promise<void> {
  const units = new Map<number, number>();
  for (const item of items) {
    if (item.quantity > 0) units.set(item.productId, (units.get(item.productId) ?? 0) + item.quantity);
  }
  for (const [productId, quantity] of [...units].sort((a, b) => a[0] - b[0])) {
    if (direction === 1) {
      await tx.$executeRaw`UPDATE \`Product\` SET soldCount = soldCount + ${quantity} WHERE id = ${productId}`;
    } else {
      await tx.$executeRaw`UPDATE \`Product\` SET soldCount = GREATEST(soldCount - ${quantity}, 0) WHERE id = ${productId}`;
    }
  }
}

/**
 * Releases an unpaid order: NEW + payment PENDING/FAILED → CANCELLED +
 * payment FAILED + OrderEvent(CANCELLED); the variant stock, the units in
 * Product.soldCount and the promo use go back. Race-safe (conditional update on the order row): returns false
 * when the order was paid, cancelled or (with `staleBefore`) touched since.
 *   staleBefore → only when the order was last updated before this time (expiry);
 *   restoreCart → also put the ordered lines back into the cart (a payment
 *                 that could not even be started, right after placement).
 */
async function releaseUnpaidOrder(orderId: number, options: { staleBefore?: Date; restoreCart?: boolean } = {}): Promise<boolean> {
  const run = () =>
    prisma.$transaction(async (tx) => {
      const head = await tx.order.findUnique({ where: { id: orderId }, select: { userId: true } });
      if (!head) return false;
      if (options.restoreCart) await lockUserRow(tx, head.userId);
      const updated = await tx.order.updateMany({
        where: {
          id: orderId,
          status: "NEW",
          paymentStatus: { in: UNPAID },
          ...(options.staleBefore ? { updatedAt: { lt: options.staleBefore } } : {}),
        },
        data: { status: "CANCELLED", paymentStatus: "FAILED" },
      });
      if (updated.count === 0) return false;
      const at = await nextEventTime(tx, orderId, new Date());
      await tx.orderEvent.create({ data: { orderId, status: "CANCELLED", createdAt: at } });

      const order = await tx.order.findUniqueOrThrow({
        where: { id: orderId },
        select: { userId: true, promoId: true, items: { orderBy: { id: "asc" }, select: { productId: true, variantId: true, quantity: true } } },
      });
      const byVariant = new Map<number, number>();
      for (const item of order.items) {
        if (item.variantId !== null) byVariant.set(item.variantId, (byVariant.get(item.variantId) ?? 0) + item.quantity);
      }
      // Ascending ids: the same lock order as placeOrder's stock updates.
      for (const [variantId, quantity] of [...byVariant].sort((a, b) => a[0] - b[0])) {
        await tx.$executeRaw`UPDATE ProductVariant SET stock = stock + ${quantity} WHERE id = ${variantId}`;
      }
      await adjustProductSoldCounts(tx, order.items, -1);
      if (order.promoId !== null) {
        await tx.$executeRaw`UPDATE Promo SET usedCount = usedCount - 1 WHERE id = ${order.promoId} AND usedCount > 0`;
      }

      if (options.restoreCart) {
        const cartId = await lockCartId(tx, order.userId);
        // priceSeen is in USD (the cart's price-change detection): the variant's current price, which the
        // shopper has just seen (the order's unitPrice is in its display currency).
        const variantIds = order.items.flatMap((item) => (item.variantId === null ? [] : [item.variantId]));
        const variants = variantIds.length > 0 ? await tx.productVariant.findMany({ where: { id: { in: variantIds } }, select: { id: true, price: true } }) : [];
        const usdPrice = new Map(variants.map((variant) => [variant.id, Number(variant.price)]));
        for (const item of order.items) {
          await mergeCartLine(tx, cartId, {
            productId: item.productId,
            variantId: item.variantId,
            quantity: item.quantity,
            limit: MAX_CART_QUANTITY,
            selected: true,
            priceSeen: item.variantId === null ? null : (usdPrice.get(item.variantId) ?? null),
          });
        }
      }
      return true;
    }, TRANSACTION_OPTIONS);

  try {
    return await run();
  } catch (error) {
    if (!isRetryableTransactionError(error)) throw error;
    return run();
  }
}

// ---------------------------------------------------------------------------
// Payments: verification, stopping, expiry
// ---------------------------------------------------------------------------

const PAYABLE_SELECT = {
  id: true,
  number: true,
  status: true,
  paymentMethod: true,
  paymentProvider: true,
  paymentStatus: true,
  paymentRef: true,
  total: true,
  currency: true,
  createdAt: true,
} satisfies Prisma.OrderSelect;

type PayableRow = Prisma.OrderGetPayload<{ select: typeof PAYABLE_SELECT }>;
type PayableOrder = Omit<PayableRow, "total"> & { total: number };

const toPayable = (row: PayableRow): PayableOrder => ({ ...row, total: Number(row.total) });

/** Stored in the PaymentIntent's metadata (and idempotency key) to tie it to this order row. */
const orderPaymentKey = (order: { id: number; createdAt: Date }): string => `${order.id}.${order.createdAt.getTime()}`;

/**
 * True when a provider payment belongs to the order: same order number,
 * currency and amount (minor units), and — when the payment carries one —
 * the same order row key. A PaymentIntent of another order (or of an order
 * with the same number in another database) is never accepted.
 */
export function paymentMatchesOrder(
  payment: Pick<PaymentDetails, "orderNumber" | "amountMinor" | "currency" | "orderKey">,
  order: { id: number; number: string; total: number; currency: string; createdAt: Date },
): boolean {
  if (payment.orderNumber !== order.number) return false;
  if (payment.currency.toLowerCase() !== order.currency.toLowerCase()) return false;
  // order.total / order.currency are the order's snapshot (display currency), never USD.
  if (payment.amountMinor !== stripeMinorUnits(order.total, order.currency)) return false;
  return payment.orderKey === null || payment.orderKey === orderPaymentKey(order);
}

/** Options shared by the Stripe-facing functions; `provider` replaces the configured Stripe provider (null = none). */
export interface OrderPaymentOptions {
  provider?: PaymentProvider | null;
}

/** The configured Stripe provider, or null when Stripe is not set up. */
function stripeProvider(override?: PaymentProvider | null): PaymentProvider | null {
  if (override !== undefined) return override;
  return stripeEnabled() ? getPaymentProviderById("stripe") : null;
}

const isStripeCardOrder = (order: PayableOrder): boolean => order.paymentMethod === "CARD" && order.paymentProvider === "stripe";

/**
 * Before an unpaid Stripe order is released: makes sure its PaymentIntent
 * can no longer charge the card.
 *   stopped     → cancelled, already unusable, or nothing to stop (no reference);
 *   paid        → it had succeeded: the order was marked PAID instead;
 *   busy        → still processing (or it moved on while cancelling): leave the order alone;
 *   unreachable → the provider could not be asked.
 * Without a configured provider (Stripe keys removed) the intent cannot be
 * checked; it is logged and treated as stopped so the stock is not held forever.
 */
async function stopStripePayment(order: PayableOrder, provider: PaymentProvider | null): Promise<"stopped" | "paid" | "busy" | "unreachable"> {
  const reference = order.paymentRef;
  if (!reference) return "stopped";
  if (!provider) {
    console.warn(`[orders] ${order.number}: Stripe is not configured, so PaymentIntent ${reference} cannot be checked or cancelled; releasing the order anyway`);
    return "stopped";
  }
  try {
    if (!provider.retrievePayment) {
      const status = await provider.getStatus(reference);
      if (status === "succeeded") {
        await markPaidAndNotify(order.id, reference);
        return "paid";
      }
      return status === "processing" ? "busy" : "stopped";
    }
    const details = await provider.retrievePayment(reference);
    if (details.status === "succeeded") {
      if (paymentMatchesOrder(details, order)) {
        await markPaidAndNotify(order.id, details.reference);
        return "paid";
      }
      console.error(`[orders] ${order.number}: PaymentIntent ${reference} succeeded but does not match the order (number/amount/currency); not marking it paid`);
      return "stopped";
    }
    if (details.rawStatus === "processing" || details.rawStatus === "requires_capture") return "busy";
    if (details.rawStatus === "canceled" || !provider.cancelPayment) return "stopped";
    return (await provider.cancelPayment(reference)) === "canceled" ? "stopped" : "busy";
  } catch (error) {
    console.error(`[orders] ${order.number}: could not check or cancel PaymentIntent ${reference}`, error);
    return "unreachable";
  }
}

export interface ExpireAbandonedOrdersResult {
  /** Order numbers cancelled (stock and promo use released). */
  cancelled: string[];
  /** Order numbers whose payment turned out to have succeeded (now PAID). */
  paid: string[];
  /** Order numbers left alone this time (payment processing, provider unreachable, touched meanwhile). */
  skipped: string[];
}

/**
 * Cancels abandoned Stripe card orders: status NEW, payment PENDING (or
 * FAILED after a decline), not created or touched (resumeOrderPayment touches
 * the order) within ABANDONED_CARD_ORDER_TTL_MS before `now`. For each one,
 * in its own transaction: the PaymentIntent is cancelled first (when Stripe is
 * configured) so a late confirmation cannot charge the card — an intent that
 * did succeed marks the order PAID instead — then the order becomes CANCELLED
 * (payment FAILED, OrderEvent), the variant stock and the promo use are
 * restored. Safe to run concurrently (conditional updates); `limit` bounds
 * the work per call (default 50). placeOrder runs it opportunistically; a cron
 * job or route can call it too.
 */
export async function expireAbandonedCardOrders(
  now: Date = new Date(),
  options: OrderPaymentOptions & { limit?: number } = {},
): Promise<ExpireAbandonedOrdersResult> {
  const result: ExpireAbandonedOrdersResult = { cancelled: [], paid: [], skipped: [] };
  const cutoff = new Date(now.getTime() - ABANDONED_CARD_ORDER_TTL_MS);
  const staleWhere: Prisma.OrderWhereInput = {
    status: "NEW",
    paymentMethod: "CARD",
    paymentProvider: "stripe",
    paymentStatus: { in: UNPAID },
    createdAt: { lt: cutoff },
    updatedAt: { lt: cutoff },
  };
  const rows = await prisma.order.findMany({
    where: staleWhere,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: Math.min(Math.max(options.limit ?? 50, 1), 200),
    select: PAYABLE_SELECT,
  });
  if (rows.length === 0) return result;
  const provider = stripeProvider(options.provider);

  for (const row of rows) {
    const order = toPayable(row);
    try {
      // Still abandoned? (A resume may have touched it since the query.)
      if ((await prisma.order.count({ where: { ...staleWhere, id: order.id } })) === 0) {
        result.skipped.push(order.number);
        continue;
      }
      const outcome = await stopStripePayment(order, provider);
      if (outcome === "paid") result.paid.push(order.number);
      else if (outcome !== "stopped") result.skipped.push(order.number);
      else if (await releaseUnpaidOrder(order.id, { staleBefore: cutoff })) result.cancelled.push(order.number);
      else result.skipped.push(order.number);
    } catch (error) {
      console.error(`[orders] ${order.number}: releasing the abandoned order failed`, error);
      result.skipped.push(order.number);
    }
  }
  if (result.cancelled.length > 0) console.info(`[orders] released abandoned card orders: ${result.cancelled.join(", ")}`);
  return result;
}

let sweepRunning = false;

/** Opportunistic expiry at the start of placeOrder: at most one sweep per process at a time, small batch, never throws. */
async function sweepAbandonedCardOrders(): Promise<void> {
  if (sweepRunning) return;
  sweepRunning = true;
  try {
    await expireAbandonedCardOrders(new Date(), { limit: 5 });
  } catch (error) {
    console.error("[orders] abandoned-order sweep failed", error);
  } finally {
    sweepRunning = false;
  }
}

// ---------------------------------------------------------------------------
// Placing an order
// ---------------------------------------------------------------------------

/**
 * Places an order from the user's SELECTED cart lines.
 *
 * First, outside the order transaction, abandoned Stripe orders are expired
 * (expireAbandonedCardOrders, small batch) so their stock is available again.
 *
 * One interactive transaction (15 s timeout): locks the user's row (one
 * placement per user at a time; the snapshot of every later read is taken
 * after the lock) and the selected cart lines → too_many_open_orders (cash on
 * delivery: at most MAX_OPEN_COD_ORDERS open NEW cash orders) → re-reads the
 * lines with current prices/stock in the order locale → stock_changed /
 * converts them to the locale's display currency (one getCurrencyContext read
 * per call) → promo_invalid / price_changed (expectedTotal ≠ server total in
 * that currency, or expectedCurrency ≠ the current currency) → saves the
 * courier address when asked (through createUserAddress: address-book limit
 * and default rules; a full book just skips saving) → order number from
 * OrderSequence → creates the Order (currency + exchangeRate snapshot, every
 * amount in that currency) with item snapshots, the delivery
 * snapshot and OrderEvent(NEW) → decrements stock with a conditional UPDATE
 * per variant → adds the units to Product.soldCount (adjustProductSoldCounts)
 * → bumps the promo's usedCount only while under its limit →
 * deletes exactly the ordered cart lines (a different count means another
 * request ordered or changed them: everything is rolled back). Any guard that
 * fails throws and rolls everything back.
 *
 * After commit (the payment is created for the total in the display currency):
 * card + mock → PAID (+ OrderEvent PAID); card + Stripe →
 * `requires_action` with the PaymentIntent clientSecret (confirmOrderPayment
 * finishes it; resumeOrderPayment gets a new secret later); cash on delivery
 * → NEW / PENDING. Then the confirmation email to the account's verified
 * email (never fails the order; Stripe orders get it once paid).
 */
export async function placeOrder(userId: number, rawInput: PlaceOrderInput): Promise<PlaceOrderResult> {
  const parsed = placeOrderInputSchema.safeParse(rawInput);
  if (!parsed.success) return { ok: false, error: "invalid_input", fieldErrors: zodFieldErrors(parsed.error) };
  const input = parsed.data;
  const locale = input.locale;

  // Validation that needs no database.
  let courierAddress: AddressFields | null = null;
  if (input.deliveryMethod === "COURIER" && input.addressId === undefined) {
    const address = addressFieldsSchema.safeParse(input.address ?? {});
    if (!address.success) return { ok: false, error: "address_invalid", fieldErrors: addressErrors(address.error) };
    courierAddress = address.data;
  }
  if (input.deliveryMethod === "PICKUP" && input.pickupPointId === undefined) return { ok: false, error: "pickup_invalid" };

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, emailVerified: true } });
  if (!user) return { ok: false, error: "invalid_input" };
  /** Contact email shown on the order (typed at checkout, else the account's). */
  const recipientEmail = input.recipient.email ?? user.email ?? null;
  /** Where receipts may be sent: only the account's verified email, never the typed one. */
  const receiptEmail = user.email && user.emailVerified ? user.email : null;
  const provider = input.paymentMethod === "CARD" ? getPaymentProvider() : null;
  // The locale's display currency, its rate and the delivery pricing in it, read ONCE for this
  // placement (the same cached source as getCheckoutSummary, revalidated by every admin change).
  // A rate, mapping or delivery-setting change since the shopper's last summary makes the server
  // total differ from expectedTotal → price_changed (the shopper confirms the new total).
  const { currency, delivery } = await getCurrencyContext(locale);

  await sweepAbandonedCardOrders();

  const run = () =>
    prisma.$transaction(async (tx) => {
      const now = new Date();
      // Must stay the first statements: the transaction's read snapshot is taken by the first
      // plain read, i.e. after these locks, so a second concurrent submit sees the first one's result.
      if (!(await lockUserRow(tx, userId))) throw abort({ error: "invalid_input" });
      const lockedIds = await lockSelectedCartItemIds(tx, userId);
      if (lockedIds.length === 0) throw abort({ error: "empty_cart" });

      if (input.paymentMethod === "CASH_ON_DELIVERY") {
        const open = await tx.order.count({ where: { userId, status: "NEW", paymentMethod: "CASH_ON_DELIVERY" } });
        if (open >= MAX_OPEN_COD_ORDERS) throw abort({ error: "too_many_open_orders", maxOpenOrders: MAX_OPEN_COD_ORDERS });
      }

      const usdLines = await resolveSelectedCart(tx, userId, locale, lockedIds);
      if (usdLines.length === 0) throw abort({ error: "empty_cart" });

      const shortages = stockChanges(usdLines);
      if (shortages.length > 0) throw abort({ error: "stock_changed", changes: shortages });

      // The money rule in the display currency: unit and list prices converted first (rounded to the minor unit).
      const lines = usdLines.map((line) => inCurrency(line, currency));

      let promo: { quote: PromoQuote; promoId: number } | null = null;
      if (input.promoCode) {
        const result = await quotePromoWith(tx, input.promoCode, lines, now, currency);
        if (!result.ok) {
          throw abort({ error: "promo_invalid", promoError: result.error, ...(result.minTotal !== undefined ? { minTotal: result.minTotal } : {}) });
        }
        promo = { quote: result.quote, promoId: result.promoId };
      }

      const totals = computeOrderTotals(lines, promo?.quote ?? null, currency.code, delivery);
      if (totals.listTotal + totals.deliveryFee >= MAX_ORDER_AMOUNT) throw abort({ error: "amount_too_large" });
      const otherCurrency = input.expectedCurrency !== undefined && input.expectedCurrency !== currency.code;
      if (otherCurrency || Math.abs(totals.total - input.expectedTotal) > MONEY_EPSILON) {
        throw abort({ error: "price_changed", changes: priceChanges(usdLines, currency), totals, currency });
      }

      // Delivery destination (snapshot texts in the order locale).
      let deliverySnapshot: DeliverySnapshot;
      let addressId: number | null = null;
      let pickupPointId: number | null = null;
      if (input.deliveryMethod === "PICKUP") {
        const point = await tx.pickupPoint.findFirst({
          where: { id: input.pickupPointId, isActive: true },
          include: { translations: { where: translationFilter(locale) } },
        });
        const t = point ? pickTranslation(point.translations, locale) : undefined;
        if (!point || !t) throw abort({ error: "pickup_invalid" });
        pickupPointId = point.id;
        deliverySnapshot = { method: "PICKUP", pickupPointId: point.id, name: t.name, address: t.address, hours: t.hours };
      } else {
        let fields: CourierFields;
        if (input.addressId !== undefined) {
          const saved = await tx.address.findFirst({ where: { id: input.addressId, userId } });
          if (!saved) throw abort({ error: "address_invalid" });
          addressId = saved.id;
          fields = {
            country: saved.country,
            city: saved.city,
            street: saved.street,
            building: saved.building,
            apartment: saved.apartment ?? undefined,
            postalCode: saved.postalCode,
            comment: saved.comment ?? undefined,
          };
        } else {
          const typed = courierAddress;
          if (!typed) throw abort({ error: "address_invalid" });
          fields = typed;
          if (input.saveAddress) {
            // Address-book rules apply (user lock, MAX_ADDRESSES_PER_USER, exactly one default).
            // limit_reached simply skips saving; the order still goes through.
            const saved = await createUserAddress(
              userId,
              { ...typed, fullName: input.recipient.name, phone: input.recipient.phone },
              { db: tx, makeDefault: false },
            );
            if (saved.ok) addressId = saved.address.id;
          }
        }
        deliverySnapshot = {
          method: "COURIER",
          country: fields.country,
          city: fields.city,
          street: fields.street,
          building: fields.building,
          ...(fields.apartment ? { apartment: fields.apartment } : {}),
          postalCode: fields.postalCode,
          ...(fields.comment ? { comment: fields.comment } : {}),
        };
      }

      const number = await nextOrderNumber(tx, now);
      const order = await tx.order.create({
        data: {
          number,
          userId,
          status: "NEW",
          // Snapshot: every money column below (and of the items) is in this currency at this rate.
          currency: currency.code,
          exchangeRate: currency.rate,
          subtotal: totals.subtotal,
          itemsDiscount: totals.itemsDiscount,
          discount: totals.promoDiscount,
          shippingFee: totals.deliveryFee,
          total: totals.total,
          locale: toDbLocale(locale),
          deliveryMethod: input.deliveryMethod,
          addressId,
          pickupPointId,
          deliverySnapshot,
          recipientName: input.recipient.name,
          recipientPhone: input.recipient.phone,
          recipientEmail,
          paymentMethod: input.paymentMethod,
          paymentProvider: provider?.id ?? null,
          paymentStatus: "PENDING",
          promoId: promo?.promoId ?? null,
          promoCode: promo?.quote.code ?? null,
          createdAt: now,
          items: {
            create: lines.map((line) => ({
              productId: line.productId,
              variantId: line.variantId,
              quantity: line.quantity,
              unitPrice: line.price,
              basePriceSnapshot: line.basePrice,
              nameSnapshot: line.name,
              brandSnapshot: line.brand,
              variantSnapshot: line.variantLabel,
              imageSnapshot: line.image,
              sellerSnapshot: line.seller,
            })),
          },
          events: { create: { status: "NEW", createdAt: now } },
        },
        select: { id: true, number: true, createdAt: true },
      });

      // Stock: one conditional UPDATE per variant (ascending ids → consistent lock order).
      const demand = new Map<number, ResolvedLine[]>();
      for (const line of lines) {
        if (line.variantId !== null) demand.set(line.variantId, [...(demand.get(line.variantId) ?? []), line]);
      }
      for (const [variantId, variantLines] of [...demand].sort((a, b) => a[0] - b[0])) {
        const quantity = variantLines.reduce((sum, line) => sum + line.quantity, 0);
        const affected = await tx.$executeRaw`UPDATE ProductVariant SET stock = stock - ${quantity} WHERE id = ${variantId} AND stock >= ${quantity}`;
        if (affected !== 1) {
          const current = await tx.productVariant.findUnique({ where: { id: variantId }, select: { stock: true } });
          throw abort({
            error: "stock_changed",
            changes: variantLines.map((line) => ({
              productId: line.productId,
              variantId: line.cartVariantId,
              name: line.name,
              kind: "stock" as const,
              available: Math.max(0, current?.stock ?? 0),
            })),
          });
        }
      }
      // Units sold per product (best sellers, the "popular" sort); given back on cancellation.
      await adjustProductSoldCounts(tx, lines, 1);

      // Promo usage: only while under the limit (concurrent orders cannot exceed it).
      if (promo) {
        const affected = await tx.$executeRaw`UPDATE Promo SET usedCount = usedCount + 1 WHERE id = ${promo.promoId} AND isActive = 1 AND (usageLimit IS NULL OR usedCount < usageLimit)`;
        if (affected !== 1) throw abort({ error: "promo_invalid", promoError: "usage_limit" });
      }

      // Exactly the ordered lines must go: fewer means a concurrent request already ordered (or
      // removed) them, so this order is a duplicate and everything is rolled back.
      const deleted = await tx.cartItem.deleteMany({ where: { id: { in: lines.map((line) => line.cartItemId) } } });
      if (deleted.count !== lines.length) {
        throw abort(deleted.count === 0 ? { error: "empty_cart" } : { error: "stock_changed", changes: [] });
      }
      return { orderId: order.id, number: order.number, total: totals.total, orderKey: orderPaymentKey(order) };
    }, TRANSACTION_OPTIONS);

  let placed: { orderId: number; number: string; total: number; orderKey: string };
  try {
    try {
      placed = await run();
    } catch (error) {
      if (!isRetryableTransactionError(error)) throw error;
      placed = await run(); // one retry after a deadlock / write conflict
    }
  } catch (error) {
    if (error instanceof PlaceOrderAbort) return error.failure;
    throw error;
  }

  // ---- Payment (after commit) ----
  if (input.paymentMethod === "CASH_ON_DELIVERY" || !provider) {
    await sendOrderConfirmation(placed.orderId);
    return { ok: true, number: placed.number, payment: { status: "pending" } };
  }
  if (placed.total <= 0) {
    // Nothing to charge (promo covered everything).
    await markOrderPaid(placed.orderId, null);
    await sendOrderConfirmation(placed.orderId);
    return { ok: true, number: placed.number, payment: { status: "paid" } };
  }

  let payment: CreatePaymentResult;
  try {
    // Charged in the display currency (mock: the order row is the record; Stripe: a PaymentIntent in that currency).
    payment = await provider.createPayment({
      orderNumber: placed.number,
      amount: placed.total,
      currency: currency.code,
      email: receiptEmail,
      orderKey: placed.orderKey,
    });
  } catch (error) {
    console.error(`[orders] ${placed.number}: payment could not be created`, error);
    payment = { status: "failed", reference: null };
  }
  if (payment.status === "succeeded") {
    await markOrderPaid(placed.orderId, payment.reference);
    await sendOrderConfirmation(placed.orderId);
    return { ok: true, number: placed.number, payment: { status: "paid" } };
  }
  if (payment.status === "requires_action" && payment.clientSecret) {
    await prisma.order.update({ where: { id: placed.orderId }, data: { paymentRef: payment.reference } });
    return { ok: true, number: placed.number, payment: { status: "requires_action", clientSecret: payment.clientSecret } };
  }
  await releaseUnpaidOrder(placed.orderId, { restoreCart: true });
  return { ok: false, error: "payment_failed" };
}

// ---------------------------------------------------------------------------
// Stripe confirmation, resuming and cancelling unpaid orders
// ---------------------------------------------------------------------------

export type ConfirmOrderPaymentResult =
  | { ok: true; status: "paid" | "processing" }
  | { ok: false; error: "not_found" | "not_payable" | "payment_failed" | "provider_unavailable" };

/**
 * After the browser confirmed a Stripe payment: re-checks the PaymentIntent
 * stored on the order — its metadata.orderNumber, amount and currency must
 * match the order — and marks the order PAID (+ OrderEvent, confirmation
 * email). Idempotent; only the order's owner can confirm it.
 */
export async function confirmOrderPayment(userId: number, number: string, options: OrderPaymentOptions = {}): Promise<ConfirmOrderPaymentResult> {
  const row = await prisma.order.findFirst({ where: { number, userId }, select: PAYABLE_SELECT });
  if (!row) return { ok: false, error: "not_found" };
  const order = toPayable(row);
  if (order.paymentStatus === "PAID") return { ok: true, status: "paid" };
  if (!isStripeCardOrder(order) || !order.paymentRef || order.status !== "NEW") {
    return { ok: false, error: "not_payable" };
  }
  const provider = stripeProvider(options.provider);
  if (!provider) return { ok: false, error: "provider_unavailable" };
  let status: PaymentStatusResult;
  let reference = order.paymentRef;
  try {
    if (provider.retrievePayment) {
      const details = await provider.retrievePayment(order.paymentRef);
      if (!paymentMatchesOrder(details, order)) {
        console.error(`[orders] ${number}: PaymentIntent ${details.reference} does not match the order (number/amount/currency); not marking it paid`);
        return { ok: false, error: "payment_failed" };
      }
      status = details.status;
      reference = details.reference;
    } else {
      status = await provider.getStatus(order.paymentRef);
    }
  } catch (error) {
    console.error(`[orders] ${number}: payment status check failed`, error);
    return { ok: false, error: "provider_unavailable" };
  }
  if (status === "processing") return { ok: true, status: "processing" };
  if (status === "failed") {
    await prisma.order.updateMany({ where: { id: order.id, status: "NEW", paymentStatus: "PENDING" }, data: { paymentStatus: "FAILED" } });
    return { ok: false, error: "payment_failed" };
  }
  await markPaidAndNotify(order.id, reference);
  return { ok: true, status: "paid" };
}

export type ResumeOrderPaymentResult =
  /** Confirm again in the browser with this secret (Stripe Elements), then call confirmStripePayment. */
  | { ok: true; status: "requires_action"; clientSecret: string }
  /** Nothing to pay: it already succeeded (now PAID) or is still being processed. */
  | { ok: true; status: "paid" | "processing" }
  | { ok: false; error: "not_found" | "not_payable" | "provider_unavailable" };

/**
 * "Pay now" for the owner's unpaid Stripe order (NEW, payment PENDING or
 * FAILED): retrieves the PaymentIntent (it must match the order) and returns
 * its clientSecret while it can still be confirmed; restarts the abandonment
 * clock. An intent that already succeeded marks the order PAID; a cancelled
 * one releases the order (not_payable).
 */
export async function resumeOrderPayment(userId: number, number: string, options: OrderPaymentOptions = {}): Promise<ResumeOrderPaymentResult> {
  const row = await prisma.order.findFirst({ where: { number, userId }, select: PAYABLE_SELECT });
  if (!row) return { ok: false, error: "not_found" };
  const order = toPayable(row);
  if (order.paymentStatus === "PAID") return { ok: true, status: "paid" };
  if (!isStripeCardOrder(order) || !order.paymentRef || order.status !== "NEW" || !UNPAID.includes(order.paymentStatus)) {
    return { ok: false, error: "not_payable" };
  }
  const provider = stripeProvider(options.provider);
  if (!provider?.retrievePayment) return { ok: false, error: "provider_unavailable" };
  let details: PaymentDetails;
  try {
    details = await provider.retrievePayment(order.paymentRef);
  } catch (error) {
    console.error(`[orders] ${number}: retrieving the PaymentIntent failed`, error);
    return { ok: false, error: "provider_unavailable" };
  }
  if (!paymentMatchesOrder(details, order)) {
    console.error(`[orders] ${number}: PaymentIntent ${details.reference} does not match the order (number/amount/currency); not resuming it`);
    return { ok: false, error: "not_payable" };
  }
  if (details.status === "succeeded") {
    await markPaidAndNotify(order.id, details.reference);
    return { ok: true, status: "paid" };
  }
  if (details.rawStatus === "canceled") {
    await releaseUnpaidOrder(order.id);
    return { ok: false, error: "not_payable" };
  }
  if (!details.resumable || !details.clientSecret) return { ok: true, status: "processing" };
  // Back to PENDING and restart the abandonment clock; fails when the order was released meanwhile.
  const touched = await prisma.order.updateMany({
    where: { id: order.id, status: "NEW", paymentStatus: { in: UNPAID } },
    data: { paymentStatus: "PENDING", updatedAt: new Date() },
  });
  if (touched.count === 0) return { ok: false, error: "not_payable" };
  return { ok: true, status: "requires_action", clientSecret: details.clientSecret };
}

export type CancelPendingOrderResult =
  | { ok: true; status: "CANCELLED" }
  | { ok: false; error: "not_found" | "not_cancellable" | "provider_unavailable" };

/**
 * The owner cancels an order that is not paid yet (status NEW, payment
 * PENDING or FAILED: cash on delivery or an unfinished card payment). A
 * Stripe PaymentIntent is cancelled first; one that already succeeded makes
 * the order PAID instead (not_cancellable). The stock and the promo use are
 * restored (see releaseUnpaidOrder).
 */
export async function cancelPendingOrderForUser(userId: number, number: string, options: OrderPaymentOptions = {}): Promise<CancelPendingOrderResult> {
  const row = await prisma.order.findFirst({ where: { number, userId }, select: PAYABLE_SELECT });
  if (!row) return { ok: false, error: "not_found" };
  const order = toPayable(row);
  if (order.status !== "NEW" || !UNPAID.includes(order.paymentStatus)) return { ok: false, error: "not_cancellable" };
  if (isStripeCardOrder(order) && order.paymentRef) {
    const outcome = await stopStripePayment(order, stripeProvider(options.provider));
    if (outcome === "unreachable") return { ok: false, error: "provider_unavailable" };
    if (outcome !== "stopped") return { ok: false, error: "not_cancellable" };
  }
  return (await releaseUnpaidOrder(order.id)) ? { ok: true, status: "CANCELLED" } : { ok: false, error: "not_cancellable" };
}

/**
 * Before staff settle an unpaid Stripe card order another way (admin "mark as paid": the
 * customer paid by bank transfer …), its PaymentIntent must not be able to charge the card
 * as well:
 *   stopped        → the intent is cancelled (or can no longer succeed): the caller may mark the order paid;
 *   paid           → the intent had succeeded: the order is now PAID with the real reference
 *                    (+ OrderEvent and confirmation email, as after a shopper's confirmation);
 *   busy           → still processing / could not be cancelled: leave the order alone;
 *   unreachable    → Stripe could not be asked — or is not configured, so the intent cannot be
 *                    cancelled (unlike a cancellation, marking paid is never done blind);
 *   not_applicable → not an unpaid (NEW, PENDING/FAILED) Stripe card order with a PaymentIntent.
 */
export async function stopStripePaymentBeforeManualPayment(
  orderId: number,
  options: OrderPaymentOptions = {},
): Promise<"stopped" | "paid" | "busy" | "unreachable" | "not_applicable"> {
  const row = await prisma.order.findUnique({ where: { id: orderId }, select: PAYABLE_SELECT });
  if (!row) return "not_applicable";
  const order = toPayable(row);
  if (order.status !== "NEW" || !UNPAID.includes(order.paymentStatus) || !isStripeCardOrder(order) || !order.paymentRef) return "not_applicable";
  const provider = stripeProvider(options.provider);
  if (!provider?.retrievePayment || !provider.cancelPayment) {
    console.warn(`[orders] ${order.number}: Stripe is not configured, so PaymentIntent ${order.paymentRef} cannot be cancelled; not marking the order paid`);
    return "unreachable";
  }
  return stopStripePayment(order, provider);
}

// ---------------------------------------------------------------------------
// Queries for the account pages
// ---------------------------------------------------------------------------

const PROVIDERS = new Set(["mock", "stripe"]);

/** The user's orders, newest first (summary rows for the orders list). */
export async function getUserOrders(userId: number, options: { take?: number; skip?: number } = {}): Promise<OrderSummaryDto[]> {
  const rows = await prisma.order.findMany({
    where: { userId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.min(Math.max(options.take ?? 100, 1), 200),
    skip: Math.max(options.skip ?? 0, 0),
    select: {
      number: true,
      status: true,
      createdAt: true,
      currency: true,
      exchangeRate: true,
      total: true,
      deliveryMethod: true,
      paymentMethod: true,
      paymentStatus: true,
      items: { orderBy: { id: "asc" }, select: { quantity: true, imageSnapshot: true } },
    },
  });
  const currencyOf = await orderCurrencyResolver();
  return rows.map((row) => ({
    number: row.number,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    currency: row.currency,
    exchangeRate: snapshotRate(row),
    displayCurrency: currencyOf(row),
    total: Number(row.total),
    itemsCount: row.items.reduce((sum, item) => sum + item.quantity, 0),
    previewImages: row.items.flatMap((item) => (item.imageSnapshot ? [item.imageSnapshot] : [])).slice(0, 4),
    deliveryMethod: row.deliveryMethod,
    paymentMethod: row.paymentMethod,
    paymentStatus: row.paymentStatus,
  }));
}

/**
 * One order of `userId` by number, or null when it does not exist or belongs
 * to someone else (treat both as 404). Item links use the product's current
 * slug in `viewerLocale`.
 */
export async function getUserOrder(userId: number, number: string, viewerLocale: LocaleCode): Promise<OrderDetailsDto | null> {
  const order = await prisma.order.findFirst({
    where: { number, userId },
    include: {
      items: {
        orderBy: { id: "asc" },
        include: {
          product: { select: { isActive: true, translations: { where: translationFilter(viewerLocale), select: { locale: true, slug: true } } } },
        },
      },
      events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!order) return null;

  const events = order.events.map((event) => ({ status: event.status, createdAt: event.createdAt.toISOString() }));
  const paidAt = order.paidAt?.toISOString() ?? null;
  const subtotal = Number(order.subtotal);
  const itemsDiscount = Number(order.itemsDiscount);
  const currencyOf = await orderCurrencyResolver();
  return {
    number: order.number,
    status: order.status,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    locale: fromDbLocale(order.locale),
    // Amounts below are the snapshot in the order's currency (never converted again).
    currency: order.currency,
    exchangeRate: snapshotRate(order),
    displayCurrency: currencyOf(order),
    items: order.items.map((item) => {
      const unitPrice = Number(item.unitPrice);
      return {
        id: item.id,
        productId: item.productId,
        variantId: item.variantId,
        name: item.nameSnapshot,
        brand: item.brandSnapshot,
        variant: item.variantSnapshot,
        imageUrl: item.imageSnapshot,
        seller: item.sellerSnapshot,
        quantity: item.quantity,
        unitPrice,
        basePrice: Number(item.basePriceSnapshot),
        lineTotal: round2(unitPrice * item.quantity),
        slug: item.product.isActive ? (pickTranslation(item.product.translations, viewerLocale)?.slug ?? null) : null,
      };
    }),
    events,
    timeline: buildOrderTimeline({ status: order.status, paymentMethod: order.paymentMethod, paidAt, events }),
    delivery: parseDeliverySnapshot(order.deliverySnapshot, order.deliveryMethod),
    recipient: { name: order.recipientName, phone: order.recipientPhone, email: order.recipientEmail },
    payment: {
      method: order.paymentMethod,
      provider: order.paymentProvider && PROVIDERS.has(order.paymentProvider) ? (order.paymentProvider as "mock" | "stripe") : null,
      status: order.paymentStatus,
      paidAt,
    },
    totals: {
      itemsCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
      listTotal: round2(subtotal + itemsDiscount),
      itemsDiscount,
      subtotal,
      promoDiscount: Number(order.discount),
      deliveryFee: Number(order.shippingFee),
      total: Number(order.total),
    },
    promoCode: order.promoCode,
  };
}

/**
 * "Buy again": adds the order's items that are still sold and in stock to the
 * cart (quantity capped by stock and 99, merged with existing lines, selected).
 * Returns null when the order is not the user's.
 */
export async function repeatOrderToCart(userId: number, number: string): Promise<{ added: number; skipped: number } | null> {
  const order = await prisma.order.findFirst({
    where: { number, userId },
    select: { items: { orderBy: { id: "asc" }, select: { productId: true, variantId: true, quantity: true } } },
  });
  if (!order) return null;

  const products = await prisma.product.findMany({
    where: { id: { in: [...new Set(order.items.map((item) => item.productId))] }, isActive: true },
    select: { id: true, variants: { select: { id: true, stock: true, price: true } } },
  });
  const byId = new Map(products.map((product) => [product.id, product]));

  return prisma.$transaction(async (tx) => {
    const cart = await tx.cart.upsert({ where: { userId }, create: { userId }, update: {}, select: { id: true } });
    let added = 0;
    let skipped = 0;
    for (const item of order.items) {
      const variant = item.variantId === null ? undefined : byId.get(item.productId)?.variants.find((v) => v.id === item.variantId);
      if (!variant || variant.stock <= 0) {
        skipped++;
        continue;
      }
      const limit = Math.min(MAX_CART_QUANTITY, variant.stock);
      const existing = await tx.cartItem.findFirst({ where: { cartId: cart.id, productId: item.productId, variantId: variant.id } });
      if (existing) {
        await tx.cartItem.update({
          where: { id: existing.id },
          data: { quantity: Math.max(existing.quantity, Math.min(limit, existing.quantity + item.quantity)), selected: true },
        });
      } else {
        await tx.cartItem.create({
          data: { cartId: cart.id, productId: item.productId, variantId: variant.id, quantity: Math.min(limit, item.quantity), selected: true, priceSeen: variant.price },
        });
      }
      added++;
    }
    return { added, skipped };
  }, TRANSACTION_OPTIONS);
}
