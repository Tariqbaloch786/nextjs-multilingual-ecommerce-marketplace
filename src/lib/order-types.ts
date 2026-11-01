/**
 * Order types and pure helpers shared by the server (src/lib/orders.ts, the
 * order email) and the UI. Client-safe: no Prisma, no Node APIs.
 *
 * Shapes stored in JSON columns:
 *   Order.deliverySnapshot → DeliverySnapshot (texts in the ORDER locale)
 */
import type { LocaleCode } from "@/config/site";
import { currencyFractionDigits, type DisplayCurrency } from "@/lib/money";

export const ORDER_STATUSES = ["NEW", "PAID", "PACKED", "SHIPPED", "DELIVERED", "CANCELLED"] as const;
export type OrderStatusCode = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = ["PENDING", "PAID", "FAILED", "REFUNDED"] as const;
export type PaymentStatusCode = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_METHODS = ["CARD", "CASH_ON_DELIVERY"] as const;
export type PaymentMethodCode = (typeof PAYMENT_METHODS)[number];

export const DELIVERY_METHODS = ["PICKUP", "COURIER"] as const;
export type DeliveryMethodCode = (typeof DELIVERY_METHODS)[number];

/** Steps of the shopper-facing order timeline, in order (CANCELLED ends it early). */
export const ORDER_TIMELINE_STEPS = ["NEW", "PAID", "PACKED", "SHIPPED", "DELIVERED"] as const;

/** Copy of the delivery destination at placement time (texts in the order locale). */
export type DeliverySnapshot =
  | { method: "PICKUP"; pickupPointId: number; name: string; address: string; hours: string }
  | {
      method: "COURIER";
      country: string;
      city: string;
      street: string;
      building: string;
      apartment?: string;
      postalCode: string;
      comment?: string;
    };

const str = (value: unknown): string => (typeof value === "string" ? value : "");
const optStr = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

/**
 * Narrows the JSON stored in `Order.deliverySnapshot`. Unknown or damaged
 * values fall back to an empty snapshot of `fallbackMethod` so pages never crash.
 */
export function parseDeliverySnapshot(value: unknown, fallbackMethod: DeliveryMethodCode = "PICKUP"): DeliverySnapshot {
  const record = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const method = record.method === "PICKUP" || record.method === "COURIER" ? record.method : fallbackMethod;
  if (method === "PICKUP") {
    const id = Number(record.pickupPointId);
    return {
      method,
      pickupPointId: Number.isInteger(id) ? id : 0,
      name: str(record.name),
      address: str(record.address),
      hours: str(record.hours),
    };
  }
  const snapshot: DeliverySnapshot = {
    method,
    country: str(record.country),
    city: str(record.city),
    street: str(record.street),
    building: str(record.building),
    postalCode: str(record.postalCode),
  };
  const apartment = optStr(record.apartment);
  const comment = optStr(record.comment);
  if (apartment) snapshot.apartment = apartment;
  if (comment) snapshot.comment = comment;
  return snapshot;
}

export interface OrderTimelineStep {
  status: (typeof ORDER_TIMELINE_STEPS)[number] | "CANCELLED";
  /** ISO timestamp when the step was reached, null while it is still ahead. */
  reachedAt: string | null;
  /** True for the step that matches the order's current status. */
  current: boolean;
}

/**
 * Builds the timeline from the order's events.
 *  - Card orders: NEW → PAID → PACKED → SHIPPED → DELIVERED.
 *  - Cash on delivery: the PAID step stays pending until the order is paid on
 *    delivery (it takes `paidAt`), while PACKED / SHIPPED / DELIVERED progress.
 *  - CANCELLED: the reached steps followed by a final CANCELLED step.
 */
export function buildOrderTimeline(input: {
  status: OrderStatusCode;
  paymentMethod: PaymentMethodCode;
  paidAt: string | null;
  events: { status: OrderStatusCode; createdAt: string }[];
}): OrderTimelineStep[] {
  const firstAt = new Map<OrderStatusCode, string>();
  for (const event of [...input.events].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (!firstAt.has(event.status)) firstAt.set(event.status, event.createdAt);
  }
  const steps: OrderTimelineStep[] = ORDER_TIMELINE_STEPS.map((status) => {
    let reachedAt = firstAt.get(status) ?? null;
    if (status === "PAID" && !reachedAt && input.paymentMethod === "CASH_ON_DELIVERY") reachedAt = input.paidAt;
    return { status, reachedAt, current: false };
  });

  if (input.status === "CANCELLED") {
    const reached = steps.filter((step) => step.reachedAt !== null);
    return [...reached, { status: "CANCELLED", reachedAt: firstAt.get("CANCELLED") ?? null, current: true }];
  }
  const current = steps.find((step) => step.status === input.status);
  if (current) current.current = true;
  return steps;
}

// ---------------------------------------------------------------------------
// Totals
// ---------------------------------------------------------------------------

/** Rounds to `digits` decimals (2 = the Phase 5 round2, so USD results are unchanged). */
const roundTo = (value: number, digits: number): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/**
 * The delivery part of the store settings, in the currency the totals are
 * computed in: the storefront locale's display currency
 * (`getCurrencyContext(locale).delivery` on the server, `useStoreSettings()` in
 * storefront client components; the USD settings converted, or the Currency
 * row's overrides). A whole USD `StoreSettings` object is the USD pricing.
 */
export interface DeliveryPricing {
  /** Fee when the order does not qualify for free delivery (0 = delivery is always free). */
  deliveryFee: number;
  /** Goods total after the promo discount from which delivery is free (0 = always free). */
  freeDeliveryThreshold: number;
}

export interface CheckoutTotals {
  currency: string;
  /** Units (sum of quantities). */
  itemsCount: number;
  /** Sum of list price × quantity (shown before product discounts). */
  listTotal: number;
  /** Savings against list prices: listTotal − subtotal. */
  itemsDiscount: number;
  /** Goods at the prices paid, before the promo code. */
  subtotal: number;
  /** Promo-code discount on the goods. */
  promoDiscount: number;
  deliveryFee: number;
  /** True when delivery costs nothing (threshold reached, FREE_SHIPPING promo, or a delivery fee of 0). */
  freeDelivery: boolean;
  /** How much more goods (after the promo) would make delivery free; 0 when it already is. */
  amountToFreeDelivery: number;
  /** subtotal − promoDiscount + deliveryFee. */
  total: number;
}

/**
 * The one place order money is computed (cart page, checkout page, promo
 * preview and placeOrder all call it, server and client with the same
 * `delivery` settings). Delivery is free when the goods after the promo reach
 * `delivery.freeDeliveryThreshold`, the promo is FREE_SHIPPING or the fee is 0;
 * otherwise it costs `delivery.deliveryFee` (courier and pickup cost the same).
 * An empty selection costs nothing. With the default settings (4.99 / 50) the
 * result is identical to the Phase 5 constants.
 *
 * Phase 6.1: the rule runs IN THE DISPLAY CURRENCY `currency` (ISO code). Every
 * input is already in it: line prices converted with fromUsd (src/lib/money.ts,
 * rounded to the currency's minor unit), the promo discount from quotePromo with
 * the same currency, `delivery` from getCurrencyContext(locale).delivery. Sums
 * are rounded to the currency's minor unit (2 decimals for USD, EUR, BRL, RUB,
 * BDT, CNY), so USD results are byte-identical to Phase 6.
 */
export function computeOrderTotals(
  lines: readonly { price: number; basePrice: number; quantity: number }[],
  promo: { discount: number; freeShipping: boolean } | null,
  currency: string,
  delivery: DeliveryPricing,
): CheckoutTotals {
  const digits = currencyFractionDigits(currency);
  const round = (value: number): number => roundTo(value, digits);
  const fee = round(Math.max(0, delivery.deliveryFee));
  const threshold = round(Math.max(0, delivery.freeDeliveryThreshold));
  const itemsCount = lines.reduce((sum, line) => sum + line.quantity, 0);
  const subtotal = round(lines.reduce((sum, line) => sum + line.price * line.quantity, 0));
  const listTotal = round(lines.reduce((sum, line) => sum + Math.max(line.basePrice, line.price) * line.quantity, 0));
  const itemsDiscount = round(Math.max(0, listTotal - subtotal));
  const promoDiscount = round(Math.min(subtotal, Math.max(0, promo?.discount ?? 0)));
  const goods = round(subtotal - promoDiscount);
  const freeDelivery = itemsCount === 0 || promo?.freeShipping === true || fee === 0 || goods >= threshold;
  const deliveryFee = freeDelivery ? 0 : fee;
  return {
    currency,
    itemsCount,
    listTotal,
    itemsDiscount,
    subtotal,
    promoDiscount,
    deliveryFee,
    freeDelivery,
    amountToFreeDelivery: freeDelivery ? 0 : round(threshold - goods),
    total: round(goods + deliveryFee),
  };
}

// ---------------------------------------------------------------------------
// Order DTOs (plain, serialisable: numbers and ISO strings)
// ---------------------------------------------------------------------------

/** A cart line that changed between the cart page and placing the order. */
export interface OrderLineChange {
  productId: number;
  variantId: number | null;
  name: string;
  kind: "price" | "stock";
  oldPrice?: number;
  newPrice?: number;
  /** Units still available (0 = sold out or no longer sold). */
  available?: number;
}

/**
 * Money of a PLACED order: every amount on the order is in its snapshot
 * currency (Order.currency, rate Order.exchangeRate at placement). Format with
 * formatMoney(amount, dto.displayCurrency, locale); the USD equivalent of an
 * amount is amount / exchangeRate.
 */
interface OrderMoneyFields {
  /** ISO code the order was placed and charged in. */
  currency: string;
  /** Units of `currency` per 1 USD at placement (1 for USD). */
  exchangeRate: number;
  /** `currency` with the symbol position currently configured for it (admin Settings). */
  displayCurrency: DisplayCurrency;
}

export interface OrderSummaryDto extends OrderMoneyFields {
  number: string;
  status: OrderStatusCode;
  createdAt: string;
  total: number;
  /** Units in the order. */
  itemsCount: number;
  /** Up to four item images for the list preview. */
  previewImages: string[];
  deliveryMethod: DeliveryMethodCode;
  paymentMethod: PaymentMethodCode;
  paymentStatus: PaymentStatusCode;
}

export interface OrderItemDto {
  id: number;
  productId: number;
  variantId: number | null;
  /** Snapshot in the order locale (without the brand). */
  name: string;
  brand: string | null;
  /** e.g. "Blue · Storage: 256 GB"; null when the product has no differing variants. */
  variant: string | null;
  imageUrl: string | null;
  seller: string | null;
  quantity: number;
  unitPrice: number;
  basePrice: number;
  lineTotal: number;
  /** Current product slug in the viewer's locale (for links); null when the product is no longer sold. */
  slug: string | null;
}

export interface OrderTotalsDto {
  itemsCount: number;
  listTotal: number;
  itemsDiscount: number;
  subtotal: number;
  promoDiscount: number;
  deliveryFee: number;
  total: number;
}

export interface OrderDetailsDto extends OrderMoneyFields {
  number: string;
  status: OrderStatusCode;
  createdAt: string;
  updatedAt: string;
  /** Locale the order was placed in (language of the snapshots). */
  locale: LocaleCode;
  items: OrderItemDto[];
  events: { status: OrderStatusCode; createdAt: string }[];
  timeline: OrderTimelineStep[];
  delivery: DeliverySnapshot;
  recipient: { name: string; phone: string; email: string | null };
  payment: {
    method: PaymentMethodCode;
    provider: "mock" | "stripe" | null;
    status: PaymentStatusCode;
    paidAt: string | null;
  };
  totals: OrderTotalsDto;
  promoCode: string | null;
}

// ---------------------------------------------------------------------------
// Unpaid orders (limits and shopper actions)
// ---------------------------------------------------------------------------

/** Open (status NEW) cash-on-delivery orders a shopper may have at once; placeOrder answers `too_many_open_orders` beyond it. */
export const MAX_OPEN_COD_ORDERS = 5;

/**
 * Largest order (goods at list prices + delivery) in its display currency; placeOrder answers
 * `amount_too_large` from here on. The Order / OrderItem money columns are DECIMAL(15, 2)
 * (< 10^13), and JS numbers stay exact to the cent well beyond this.
 */
export const MAX_ORDER_AMOUNT = 1_000_000_000_000;

/**
 * Minutes after which an unpaid Stripe order (NEW, payment PENDING or FAILED,
 * untouched since) is cancelled and its stock and promo use released.
 * Resuming the payment restarts the clock.
 */
export const ABANDONED_CARD_ORDER_TTL_MINUTES = 30;

/**
 * What the shopper can do with an unpaid order on the order page:
 *  - `canCancel`: NEW and not paid → `cancelPendingOrder({ number })` (src/actions/orders.ts);
 *  - `canResumePayment`: a Stripe card order that is not paid yet →
 *    `resumeStripePayment({ number })` (src/actions/checkout.ts) gives a fresh clientSecret.
 */
export function orderPaymentActions(order: {
  status: OrderStatusCode;
  paymentMethod: PaymentMethodCode;
  paymentStatus: PaymentStatusCode;
  provider: "mock" | "stripe" | null;
}): { canCancel: boolean; canResumePayment: boolean } {
  const unpaid = order.status === "NEW" && (order.paymentStatus === "PENDING" || order.paymentStatus === "FAILED");
  return { canCancel: unpaid, canResumePayment: unpaid && order.paymentMethod === "CARD" && order.provider === "stripe" };
}
