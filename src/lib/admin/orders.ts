/**
 * Admin orders (server only).
 *
 *   listAdminOrders(user, params)            → the orders table (seller-scoped; sellers see only their lines' count and subtotal)
 *   getAdminOrder(user, number, locale)      → the order page / invoice (sellers: only their lines, no totals of others, no promo,
 *                                              no customer contact, no internal note), or null when missing / out of scope
 *   changeOrderStatus(user, input)           → ADMIN: one status step (rules in src/components/admin/orders/order-rules.ts),
 *                                              stock / soldCount / promo / payment effects in ONE transaction with a conditional
 *                                              update; an open Stripe PaymentIntent is stopped first (cancel and mark paid);
 *                                              a PAID card order is refunded through its provider before it is cancelled
 *   updateOrderNote(user, input)             → ADMIN: the staff-only internal note (conflict when it changed meanwhile)
 *
 * Shopper-facing order code (placing, paying, the shopper's own cancellation)
 * lives in src/lib/orders.ts; this module only reads it and reuses
 * cancelPendingOrderForUser for unpaid Stripe orders (the PaymentIntent must
 * be stopped before the order is released, exactly as for a shopper).
 *
 * Money: every amount of an order is in its snapshot currency (Order.currency
 * at Order.exchangeRate per USD); DTOs carry `displayCurrency` to format it and
 * the USD equivalent (amount / exchangeRate) where staff compare orders (list
 * sorting by total, the order page's "Total in USD").
 *
 * Audit (src/lib/admin/audit.ts, entity "order", id = Order.id), written in the
 * mutation's transaction: "order.status" (before / after status and payment
 * status), "order.markPaid" (NEW → PAID of an unpaid Stripe card order: the
 * PaymentIntent stopped, or found paid), "order.refund" (a paid order became
 * REFUNDED: amount, currency, provider, refundReference), "order.note".
 * Who changed a status is also written to the server log (`[admin] order … by user …`).
 */
import { Prisma } from "@prisma/client";
import {
  nextOrderStatuses,
  statusChangeEffects,
  type TargetOrderStatus,
} from "@/components/admin/orders/order-rules";
import type { OrdersTableConfig } from "@/components/admin/orders/table-config";
import { DEFAULT_CURRENCY, type LocaleCode } from "@/config/site";
import { AdminAccessError, isAdmin, orderItemScope, orderScope, type StaffUser } from "@/lib/admin/access";
import type { AdminActionFailure } from "@/lib/admin/action-result";
import { writeAdminLog } from "@/lib/admin/audit";
import { parseOrderNumber, phoneDigits } from "@/lib/admin/search";
import { dateRangeBounds, resolvePage, type TableParams } from "@/lib/admin/table-params";
import { stripeEnabled } from "@/lib/env";
import { fromDbLocale, pickTranslation, translationFilter } from "@/lib/i18n-db";
import type { DisplayCurrency } from "@/lib/money";
import { orderCurrencyResolver, snapshotRate, usdEquivalent } from "@/lib/order-currency";
import {
  buildOrderTimeline,
  parseDeliverySnapshot,
  type DeliveryMethodCode,
  type DeliverySnapshot,
  type OrderStatusCode,
  type OrderTimelineStep,
  type OrderTotalsDto,
  type PaymentMethodCode,
  type PaymentStatusCode,
} from "@/lib/order-types";
import { adjustProductSoldCounts, cancelPendingOrderForUser, paymentMatchesOrder, stopStripePaymentBeforeManualPayment } from "@/lib/orders";
import { getPaymentProviderById, type PaymentProvider } from "@/lib/payments";
import { prisma } from "@/lib/prisma";

type Tx = Prisma.TransactionClient;

const round2 = (value: number): number => Math.round(value * 100) / 100;
const TRANSACTION_OPTIONS = { maxWait: 5_000, timeout: 15_000 } as const;

/** Escapes LIKE wildcards (Prisma passes `contains` values through unescaped). */
const likeValue = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

const isRetryableTransactionError = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2034" || error.code === "P2028");

const providerOf = (value: string | null): "mock" | "stripe" | null => (value === "mock" || value === "stripe" ? value : null);

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

export interface AdminOrderRow {
  number: string;
  createdAt: string;
  status: OrderStatusCode;
  paymentMethod: PaymentMethodCode;
  paymentStatus: PaymentStatusCode;
  deliveryMethod: DeliveryMethodCode;
  /** The order's snapshot currency (`amount` is in it). */
  currency: string;
  displayCurrency: DisplayCurrency;
  /** Admin: the order total. Seller: the subtotal of the seller's own lines (unit price × quantity). */
  amount: number;
  /** `amount` in USD (amount / exchangeRate); null when the order is in USD. */
  amountUsd: number | null;
  /** Units in the order (seller: own lines only). */
  itemsCount: number;
  /** Name typed at checkout. */
  recipientName: string;
  /** Admin only (null for sellers): the account's name. */
  accountName: string | null;
  /** Admin only: the contact email (typed at checkout, else the account's). */
  email: string | null;
  /** Admin only: the recipient phone. */
  phone: string | null;
}

export interface AdminOrderList {
  rows: AdminOrderRow[];
  total: number;
  page: number;
  pageCount: number;
}

/** Search on the orders list: an order number (exact, padded), else recipient / account name, email or phone. */
function searchWhere(user: StaffUser, query: string): Prisma.OrderWhereInput {
  const number = parseOrderNumber(query);
  if (number) return { number };
  const value = likeValue(query);
  const conditions: Prisma.OrderWhereInput[] = [{ recipientName: { contains: value } }];
  // Part of a number ("000012", "2026-0000").
  if (/^[\d-]{3,}$/.test(query)) conditions.push({ number: { contains: value } });
  if (isAdmin(user)) {
    // Sellers never see contact details, so they cannot search by them either.
    conditions.push({ user: { name: { contains: value } } });
    if (!/\s/.test(query)) conditions.push({ recipientEmail: { contains: value } }, { user: { email: { contains: value } } });
    const phone = phoneDigits(query);
    if (phone) {
      const digits = likeValue(phone);
      conditions.push({ recipientPhone: { contains: digits } }, { user: { phone: { contains: digits } } });
    }
  }
  return { OR: conditions };
}

/** Prisma filter for the list (scope first, combined with AND so filters can never widen it). */
export function adminOrdersWhere(user: StaffUser, params: TableParams<OrdersTableConfig>): Prisma.OrderWhereInput {
  const { filters } = params;
  const and: Prisma.OrderWhereInput[] = [orderScope(user)];
  if (filters.status.length > 0) and.push({ status: { in: filters.status } });
  if (filters.paymentStatus.length > 0) and.push({ paymentStatus: { in: filters.paymentStatus } });
  if (filters.paymentMethod) and.push({ paymentMethod: filters.paymentMethod });
  if (filters.delivery) and.push({ deliveryMethod: filters.delivery });
  const created = dateRangeBounds(filters.created);
  if (created.gte || created.lt) and.push({ createdAt: created });
  // Orders of one account: admins only (sellers never see who the customer is).
  if (filters.customer !== null && isAdmin(user)) and.push({ userId: filters.customer });
  if (params.q) and.push(searchWhere(user, params.q));
  return { AND: and };
}

const LIST_SELECT = {
  id: true,
  number: true,
  createdAt: true,
  status: true,
  paymentMethod: true,
  paymentStatus: true,
  deliveryMethod: true,
  currency: true,
  exchangeRate: true,
  total: true,
  recipientName: true,
  recipientEmail: true,
  recipientPhone: true,
  user: { select: { name: true, email: true } },
} satisfies Prisma.OrderSelect;

/** Ids ordered by an amount (ties: newer id first when descending, like the default order). */
const orderedIds = (amounts: Map<number, number>, dir: "asc" | "desc"): number[] =>
  [...amounts].sort((a, b) => (a[1] === b[1] ? b[0] - a[0] : dir === "desc" ? b[1] - a[1] : a[1] - b[1])).map(([id]) => id);

type ListRow = Prisma.OrderGetPayload<{ select: typeof LIST_SELECT }>;

/**
 * One page of the orders table. Sellers: only orders with their items; amounts and counts of their lines only.
 * Sorting by total compares USD equivalents (amount / exchangeRate), so orders in different currencies sort correctly.
 */
export async function listAdminOrders(user: StaffUser, params: TableParams<OrdersTableConfig>): Promise<AdminOrderList> {
  const where = adminOrdersWhere(user, params);
  const admin = isAdmin(user);
  const dir = params.sort.desc ? "desc" : "asc";

  let total: number;
  let rows: ListRow[];
  let page: number;
  let pageCount: number;

  if (params.sort.id === "total") {
    // USD equivalents per order (admins: the total; sellers: THEIR subtotal), which Prisma cannot order by: compute, sort, page.
    const amounts = new Map<number, number>();
    if (admin) {
      const all = await prisma.order.findMany({ where, select: { id: true, total: true, exchangeRate: true } });
      for (const row of all) amounts.set(row.id, Number(row.total) / snapshotRate(row));
    } else {
      const lines = await prisma.orderItem.findMany({
        where: { AND: [orderItemScope(user), { order: where }] },
        select: { orderId: true, quantity: true, unitPrice: true, order: { select: { exchangeRate: true } } },
      });
      for (const line of lines) {
        amounts.set(line.orderId, (amounts.get(line.orderId) ?? 0) + (Number(line.unitPrice) * line.quantity) / snapshotRate(line.order));
      }
    }
    const ordered = orderedIds(amounts, dir);
    total = ordered.length;
    const resolved = resolvePage(params, total);
    page = resolved.page;
    pageCount = resolved.pageCount;
    const ids = ordered.slice(resolved.skip, resolved.skip + resolved.take);
    const found = await prisma.order.findMany({ where: { id: { in: ids } }, select: LIST_SELECT });
    const byId = new Map(found.map((row) => [row.id, row]));
    rows = ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
  } else {
    total = await prisma.order.count({ where });
    const resolved = resolvePage(params, total);
    page = resolved.page;
    pageCount = resolved.pageCount;
    rows = await prisma.order.findMany({ where, orderBy: [{ createdAt: dir }, { id: dir }], skip: resolved.skip, take: resolved.take, select: LIST_SELECT });
  }

  // Units (and the seller's subtotal) of the visible lines of these orders.
  const lines = rows.length
    ? await prisma.orderItem.findMany({
        where: { AND: [{ orderId: { in: rows.map((row) => row.id) } }, orderItemScope(user)] },
        select: { orderId: true, quantity: true, unitPrice: true },
      })
    : [];
  const units = new Map<number, number>();
  const subtotals = new Map<number, number>();
  for (const line of lines) {
    units.set(line.orderId, (units.get(line.orderId) ?? 0) + line.quantity);
    subtotals.set(line.orderId, (subtotals.get(line.orderId) ?? 0) + Number(line.unitPrice) * line.quantity);
  }

  const currencyOf = await orderCurrencyResolver();
  return {
    total,
    page,
    pageCount,
    rows: rows.map((row) => {
      const amount = admin ? Number(row.total) : round2(subtotals.get(row.id) ?? 0);
      const displayCurrency = currencyOf(row);
      return {
      number: row.number,
      createdAt: row.createdAt.toISOString(),
      status: row.status,
      paymentMethod: row.paymentMethod,
      paymentStatus: row.paymentStatus,
      deliveryMethod: row.deliveryMethod,
      currency: row.currency,
      displayCurrency,
      amount,
      amountUsd: displayCurrency.code === DEFAULT_CURRENCY ? null : usdEquivalent(amount, row),
      itemsCount: units.get(row.id) ?? 0,
      recipientName: row.recipientName,
      accountName: admin ? row.user.name : null,
      email: admin ? (row.recipientEmail ?? row.user.email) : null,
      phone: admin ? row.recipientPhone : null,
      };
    }),
  };
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

export interface AdminOrderItemDto {
  id: number;
  productId: number;
  /** Current product SKU (null when the product no longer exists). */
  sku: string | null;
  /** Snapshot in the order locale (without the brand). */
  name: string;
  brand: string | null;
  variant: string | null;
  imageUrl: string | null;
  seller: string | null;
  quantity: number;
  unitPrice: number;
  basePrice: number;
  lineTotal: number;
  /** Current storefront slug in the viewer locale (English fallback) while the product is sold; null otherwise. */
  storeSlug: string | null;
  /** The viewer may open the product in the admin (admins: always; sellers: their products). */
  editable: boolean;
}

export interface AdminOrderCustomer {
  id: number;
  name: string | null;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  isBlocked: boolean;
  preferredLocale: LocaleCode | null;
  ordersCount: number;
}

export interface AdminOrderDetail {
  id: number;
  number: string;
  status: OrderStatusCode;
  createdAt: string;
  updatedAt: string;
  /** Locale the order was placed in (language of the snapshots). */
  locale: LocaleCode;
  /** Snapshot currency: every amount of the order is in it (never converted again). */
  currency: string;
  /** Units of `currency` per 1 USD at placement (1 for USD). */
  exchangeRate: number;
  displayCurrency: DisplayCurrency;
  /** Admin only, for orders not in USD: the total in USD (total / exchangeRate). */
  usdTotal: number | null;
  /** "admin": everything; "seller": only the seller's lines and no customer contact, totals, promo or note. */
  view: "admin" | "seller";
  items: AdminOrderItemDto[];
  /** Units and goods total of `items` (for sellers: their part of the order). */
  itemsCount: number;
  itemsSubtotal: number;
  /** Admin only: the order's money summary. */
  totals: OrderTotalsDto | null;
  /** Admin only. */
  promoCode: string | null;
  events: { status: OrderStatusCode; createdAt: string }[];
  timeline: OrderTimelineStep[];
  delivery: DeliverySnapshot;
  /** Sellers get the name only (phone / email null). */
  recipient: { name: string; phone: string | null; email: string | null };
  /** Admin only: the customer account. */
  customer: AdminOrderCustomer | null;
  payment: {
    method: PaymentMethodCode;
    provider: "mock" | "stripe" | null;
    status: PaymentStatusCode;
    paidAt: string | null;
    /** Admin only: provider reference (PaymentIntent id, mock_…). */
    reference: string | null;
  };
  /** Admin only (null for sellers, who never see it). */
  internalNote: string | null;
  /** Admin only: the statuses the order can be moved to now. */
  nextStatuses: TargetOrderStatus[];
}

/**
 * The order `number` as the staff user may see it, or null when it does not
 * exist or is outside the user's scope (treat both as 404). Item links use
 * `viewerLocale` for the storefront slug.
 */
export async function getAdminOrder(user: StaffUser, number: string, viewerLocale: LocaleCode): Promise<AdminOrderDetail | null> {
  const admin = isAdmin(user);
  const order = await prisma.order.findFirst({
    where: { AND: [{ number }, orderScope(user)] },
    include: {
      items: {
        where: orderItemScope(user),
        orderBy: { id: "asc" },
        include: {
          product: {
            select: {
              sku: true,
              isActive: true,
              sellerId: true,
              translations: { where: translationFilter(viewerLocale), select: { locale: true, slug: true } },
            },
          },
        },
      },
      events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      user: {
        select: { id: true, name: true, email: true, emailVerified: true, phone: true, isBlocked: true, preferredLocale: true, _count: { select: { orders: true } } },
      },
    },
  });
  if (!order) return null;
  // Defence in depth: a seller must have at least one line here (the scope guarantees it).
  if (!admin && order.items.length === 0) return null;

  const ownSeller = (sellerId: number): boolean => admin || (user.sellerId !== null && sellerId === user.sellerId);
  const items: AdminOrderItemDto[] = order.items.map((item) => {
    const unitPrice = Number(item.unitPrice);
    return {
      id: item.id,
      productId: item.productId,
      sku: item.product.sku,
      name: item.nameSnapshot,
      brand: item.brandSnapshot,
      variant: item.variantSnapshot,
      imageUrl: item.imageSnapshot,
      seller: item.sellerSnapshot,
      quantity: item.quantity,
      unitPrice,
      basePrice: Number(item.basePriceSnapshot),
      lineTotal: round2(unitPrice * item.quantity),
      storeSlug: item.product.isActive ? (pickTranslation(item.product.translations, viewerLocale)?.slug ?? null) : null,
      editable: ownSeller(item.product.sellerId),
    };
  });

  const events = order.events.map((event) => ({ status: event.status, createdAt: event.createdAt.toISOString() }));
  const paidAt = order.paidAt?.toISOString() ?? null;
  const subtotal = Number(order.subtotal);
  const itemsDiscount = Number(order.itemsDiscount);
  const itemsCount = items.reduce((sum, item) => sum + item.quantity, 0);
  const displayCurrency = (await orderCurrencyResolver())(order);
  const inUsd = displayCurrency.code === DEFAULT_CURRENCY;

  return {
    id: order.id,
    number: order.number,
    status: order.status,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    locale: fromDbLocale(order.locale),
    currency: order.currency,
    exchangeRate: snapshotRate(order),
    displayCurrency,
    usdTotal: admin && !inUsd ? usdEquivalent(Number(order.total), order) : null,
    view: admin ? "admin" : "seller",
    items,
    itemsCount,
    itemsSubtotal: round2(items.reduce((sum, item) => sum + item.lineTotal, 0)),
    totals: admin
      ? {
          itemsCount,
          listTotal: round2(subtotal + itemsDiscount),
          itemsDiscount,
          subtotal,
          promoDiscount: Number(order.discount),
          deliveryFee: Number(order.shippingFee),
          total: Number(order.total),
        }
      : null,
    promoCode: admin ? order.promoCode : null,
    events,
    timeline: buildOrderTimeline({ status: order.status, paymentMethod: order.paymentMethod, paidAt, events }),
    delivery: parseDeliverySnapshot(order.deliverySnapshot, order.deliveryMethod),
    recipient: {
      name: order.recipientName,
      phone: admin ? order.recipientPhone : null,
      email: admin ? order.recipientEmail : null,
    },
    customer: admin
      ? {
          id: order.user.id,
          name: order.user.name,
          email: order.user.email,
          emailVerified: order.user.emailVerified !== null,
          phone: order.user.phone,
          isBlocked: order.user.isBlocked,
          preferredLocale: order.user.preferredLocale ? fromDbLocale(order.user.preferredLocale) : null,
          ordersCount: order.user._count.orders,
        }
      : null,
    payment: {
      method: order.paymentMethod,
      provider: providerOf(order.paymentProvider),
      status: order.paymentStatus,
      paidAt,
      reference: admin ? order.paymentRef : null,
    },
    internalNote: admin ? order.internalNote : null,
    nextStatuses: admin ? nextOrderStatuses(order) : [],
  };
}

// ---------------------------------------------------------------------------
// Status changes (ADMIN)
// ---------------------------------------------------------------------------

export type ChangeOrderStatusFailure = AdminActionFailure<"not_found" | "conflict" | "invalid_state"> & {
  /**
   * invalid_state from the payment provider: the payment is still being processed / the provider could not be
   * reached (or is not configured) / it refused to refund the payment (the order then stays as it was).
   */
  reason?: "payment_processing" | "payment_provider" | "refund_failed" | "refunded_not_cancelled";
};

/** A provider refund made by the cancellation (amount in the order's currency). */
export interface OrderRefund {
  amount: number;
  currency: string;
  provider: "mock" | "stripe";
  refundReference: string | null;
}

export type ChangeOrderStatusResult =
  | {
      ok: true;
      orderId: number;
      number: string;
      status: TargetOrderStatus;
      paymentStatus: PaymentStatusCode;
      /** Stock went back to the variants (cancellation). */
      stockRestored: boolean;
      /** Products whose stock / sold count changed (storefront revalidation). */
      productIds: number[];
      /** A paid order was marked REFUNDED. */
      refunded: boolean;
      /** The money went back through the payment provider (null: no provider refund, e.g. cash or a 0 total). */
      refund: OrderRefund | null;
      /**
       * NEW → PAID of a Stripe order whose PaymentIntent had already succeeded: the card payment was
       * recorded (real reference) and the customer got the order confirmation, so no status email is due.
       */
      paidByCard: boolean;
    }
  | ChangeOrderStatusFailure;

/** Thrown inside the transaction to roll it back with an expected failure. */
class StatusChangeAbort extends Error {
  constructor(readonly failure: ChangeOrderStatusFailure) {
    super(failure.error);
    this.name = "StatusChangeAbort";
  }
}

/** A timestamp strictly after the order's latest event (events must be strictly increasing; same rule as src/lib/orders.ts). */
async function nextEventTime(tx: Tx, orderId: number, now: Date): Promise<Date> {
  const last = await tx.orderEvent.findFirst({ where: { orderId }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { createdAt: true } });
  return last && last.createdAt.getTime() >= now.getTime() ? new Date(last.createdAt.getTime() + 1) : now;
}

const STATUS_SELECT = {
  id: true,
  number: true,
  userId: true,
  status: true,
  paymentMethod: true,
  paymentProvider: true,
  paymentStatus: true,
  paymentRef: true,
  promoId: true,
  total: true,
  currency: true,
  createdAt: true,
} satisfies Prisma.OrderSelect;

type StatusRow = Prisma.OrderGetPayload<{ select: typeof STATUS_SELECT }>;

export interface ChangeOrderStatusOptions {
  now?: Date;
  /** Replaces the configured Stripe provider (tests; null = Stripe not configured). */
  provider?: PaymentProvider | null;
  /** Replaces the provider that refunds a paid card order on cancellation, whatever its id (tests). */
  refundProvider?: PaymentProvider | null;
}

/** Idempotency key of the full refund of an order: stable per order row, so a retry can never refund twice. */
export const orderRefundKey = (order: { id: number; number: string }): string => `refund-${order.number}-${order.id}`;

type RefundOutcome =
  /** The provider refunded (or is refunding) the payment. */
  | { kind: "refunded"; refund: OrderRefund }
  /** Nothing to return through a provider: not a card payment, a 0 total, or the card was never charged (paid another way). */
  | { kind: "manual" }
  | { kind: "failed"; reason: string }
  | { kind: "processing" }
  | { kind: "unreachable" };

/**
 * Before a PAID order is cancelled: returns the money through the provider it
 * was paid with (full amount in the order's currency, idempotency key
 * orderRefundKey). Stripe: the PaymentIntent is read first and must be the
 * order's (number, amount, currency); one that never succeeded (the admin
 * recorded a payment received another way) has nothing to refund → manual.
 */
async function refundPaidOrder(order: StatusRow, options: ChangeOrderStatusOptions): Promise<RefundOutcome> {
  const providerId = providerOf(order.paymentProvider);
  const total = Number(order.total);
  if (order.paymentMethod !== "CARD" || providerId === null || order.paymentRef === null || total <= 0) return { kind: "manual" };
  let provider: PaymentProvider | null;
  if (options.refundProvider !== undefined) provider = options.refundProvider;
  else if (providerId === "mock") provider = getPaymentProviderById("mock");
  else if (options.provider !== undefined) provider = options.provider;
  else provider = stripeEnabled() ? getPaymentProviderById("stripe") : null;
  if (!provider) {
    console.warn(`[admin] order ${order.number}: ${providerId} is not configured, so payment ${order.paymentRef} cannot be refunded; not cancelling the order`);
    return { kind: "unreachable" };
  }
  const reference = order.paymentRef;
  try {
    if (provider.retrievePayment) {
      const details = await provider.retrievePayment(reference);
      if (details.status !== "succeeded") {
        if (details.rawStatus === "processing" || details.rawStatus === "requires_capture") return { kind: "processing" };
        console.info(`[admin] order ${order.number}: payment ${reference} was never charged (${details.rawStatus}); nothing to refund through ${providerId}`);
        return { kind: "manual" };
      }
      if (!paymentMatchesOrder(details, { id: order.id, number: order.number, total, currency: order.currency, createdAt: order.createdAt })) {
        console.error(`[admin] order ${order.number}: payment ${reference} does not match the order (number/amount/currency); not refunding it`);
        return { kind: "failed", reason: "payment_mismatch" };
      }
    }
    const result = await provider.refundPayment({ reference, amount: total, currency: order.currency, idempotencyKey: orderRefundKey(order) });
    if (result.status === "failed") {
      console.error(`[admin] order ${order.number}: refund of ${reference} failed (${result.reason}); the order stays ${order.status}`);
      return { kind: "failed", reason: result.reason };
    }
    return { kind: "refunded", refund: { amount: total, currency: order.currency, provider: providerId, refundReference: result.refundReference } };
  } catch (error) {
    console.error(`[admin] order ${order.number}: the payment provider could not refund ${reference}`, error);
    return { kind: "unreachable" };
  }
}

/**
 * Moves order `number` from `from` (the status the admin saw) to `to`.
 *   not_found     → no such order
 *   conflict      → the order is no longer in `from` (changed meanwhile, also detected inside the transaction)
 *   invalid_state → `to` is not allowed from `from` (e.g. DELIVERED → anything, NEW → PACKED for a card order)
 *
 * One transaction: the order row is locked and re-checked (status and payment
 * status), the status changes with one OrderEvent, then for a cancellation the
 * stock of every line goes back to its variant (ascending variant ids, the lock
 * order of placeOrder), the units leave Product.soldCount
 * (adjustProductSoldCounts, never below 0) and the promo use is given back
 * (`usedCount > 0` guard). The audit entries are written in the same transaction.
 *
 * Cancelling a PAID card order refunds it FIRST, through the provider it was
 * paid with (refundPaidOrder: full amount in the order's currency, idempotency
 * key orderRefundKey). A refusal → invalid_state `refund_failed`, the provider
 * unreachable or not configured → `payment_provider`, a payment still
 * processing → `payment_processing`; in every case the order is unchanged. After
 * a successful refund the cancellation also applies when another admin moved the
 * order forward meanwhile (anything but DELIVERED / CANCELLED), because the money
 * is already back; the payment becomes REFUNDED and "order.refund" is recorded.
 * When the cancellation itself cannot be saved (the order reached DELIVERED
 * meanwhile, or the write failed) the payment is still marked REFUNDED, the
 * refund recorded with orderCancelled false, and the result is conflict with
 * reason `refunded_not_cancelled` (stock stays out). Cash orders and card
 * payments collected another way are marked REFUNDED without a provider call
 * (the money is returned outside the store), as in Phase 6.
 *
 * An unpaid Stripe card order (NEW with a PaymentIntent) is cancelled through
 * cancelPendingOrderForUser so its PaymentIntent is cancelled first and can no
 * longer charge the card (same path as the shopper's own cancellation).
 * Marking such an order PAID (money received another way) also cancels the
 * PaymentIntent first (stopStripePaymentBeforeManualPayment), so the shopper's
 * open checkout cannot charge the card as well: an intent that had already
 * succeeded records the card payment instead (ok, PAID, `paidByCard`); one that
 * is still processing → invalid_state `payment_processing`; Stripe unreachable
 * or not configured → invalid_state `payment_provider`. Mock and cash orders
 * are unaffected. `options.provider` replaces the configured Stripe provider and
 * `options.refundProvider` the refunding provider (tests).
 *
 * The status email is NOT sent here; the caller sends it after the commit
 * (sendOrderStatusEmail in src/lib/email/order-status.ts) and revalidates the
 * storefront pages of `productIds` when the stock changed.
 */
export async function changeOrderStatus(
  user: StaffUser,
  input: { number: string; from: OrderStatusCode; to: TargetOrderStatus },
  options: ChangeOrderStatusOptions = {},
): Promise<ChangeOrderStatusResult> {
  if (!isAdmin(user)) throw new AdminAccessError("forbidden", `seller account ${user.id} tried to change the status of order ${input.number}`);
  const order = await prisma.order.findUnique({ where: { number: input.number }, select: STATUS_SELECT });
  if (!order) return { ok: false, error: "not_found" };
  if (order.status !== input.from) return { ok: false, error: "conflict" };
  if (!(nextOrderStatuses(order) as readonly string[]).includes(input.to)) return { ok: false, error: "invalid_state" };

  const unpaid = order.paymentStatus === "PENDING" || order.paymentStatus === "FAILED";
  const openStripePayment = order.status === "NEW" && unpaid && order.paymentMethod === "CARD" && order.paymentProvider === "stripe" && order.paymentRef !== null;
  const paymentOptions = options.provider !== undefined ? { provider: options.provider } : {};
  const before = { status: order.status, paymentStatus: order.paymentStatus };
  const productIdsOf = async (): Promise<number[]> =>
    [...new Set((await prisma.orderItem.findMany({ where: { orderId: order.id }, select: { productId: true } })).map((item) => item.productId))];

  if (input.to === "CANCELLED" && openStripePayment) {
    const result = await cancelPendingOrderForUser(order.userId, order.number, paymentOptions);
    if (!result.ok) {
      if (result.error === "provider_unavailable") return { ok: false, error: "invalid_state", reason: "payment_provider" };
      // Paid meanwhile (the order is PAID now) or still processing: the admin must look again.
      const latest = await prisma.order.findUnique({ where: { id: order.id }, select: { status: true } });
      return latest && latest.status !== order.status ? { ok: false, error: "conflict" } : { ok: false, error: "invalid_state", reason: "payment_processing" };
    }
    const released = await prisma.order.findUniqueOrThrow({ where: { id: order.id }, select: { paymentStatus: true } });
    // Released by the shopper-facing path (its own transaction): record the admin's action right after it.
    await writeAdminLog(prisma, user, {
      action: "order.status",
      entity: "order",
      entityId: order.id,
      before,
      after: { status: "CANCELLED", paymentStatus: released.paymentStatus, paymentIntentCancelled: order.paymentRef },
    });
    console.info(`[admin] order ${order.number}: ${order.status} → CANCELLED by user ${user.id} (Stripe payment stopped, stock and promo released)`);
    return {
      ok: true,
      orderId: order.id,
      number: order.number,
      status: "CANCELLED",
      paymentStatus: released.paymentStatus,
      stockRestored: true,
      productIds: await productIdsOf(),
      refunded: false,
      refund: null,
      paidByCard: false,
    };
  }
  let stoppedPaymentRef: string | null = null;
  if (input.to === "PAID" && openStripePayment) {
    // The shopper's checkout may still confirm the PaymentIntent: stop it before recording another payment.
    const outcome = await stopStripePaymentBeforeManualPayment(order.id, paymentOptions);
    if (outcome === "unreachable") return { ok: false, error: "invalid_state", reason: "payment_provider" };
    if (outcome === "busy") return { ok: false, error: "invalid_state", reason: "payment_processing" };
    if (outcome === "paid" || outcome === "not_applicable") {
      // paid: the intent had succeeded and the order was marked PAID with its reference.
      // not_applicable: the order changed after it was read (paid, released …).
      const latest = await prisma.order.findUnique({ where: { id: order.id }, select: { status: true, paymentStatus: true, paymentRef: true, paidAt: true } });
      if (outcome === "paid" && latest?.status === "PAID" && latest.paymentStatus === "PAID") {
        await writeAdminLog(prisma, user, {
          action: "order.markPaid",
          entity: "order",
          entityId: order.id,
          before,
          after: { status: "PAID", paymentStatus: "PAID", paidAt: latest.paidAt, paidByCard: true, paymentRef: latest.paymentRef },
        });
        console.info(`[admin] order ${order.number}: NEW → PAID by user ${user.id} (its Stripe PaymentIntent had succeeded; the card payment was recorded)`);
        return {
          ok: true,
          orderId: order.id,
          number: order.number,
          status: "PAID",
          paymentStatus: "PAID",
          stockRestored: false,
          productIds: [],
          refunded: false,
          refund: null,
          paidByCard: true,
        };
      }
      return { ok: false, error: "conflict" };
    }
    // stopped: the PaymentIntent can no longer charge the card; record the payment the admin confirms below.
    stoppedPaymentRef = order.paymentRef;
    console.info(`[admin] order ${order.number}: Stripe PaymentIntent ${order.paymentRef ?? ""} cancelled before marking the order paid`);
  }

  const effects = statusChangeEffects(order, input.to);
  // A paid order's money goes back through its provider BEFORE anything changes; a failure leaves the order as it is.
  let refund: OrderRefund | null = null;
  if (input.to === "CANCELLED" && effects.refund) {
    const outcome = await refundPaidOrder(order, options);
    if (outcome.kind === "failed") return { ok: false, error: "invalid_state", reason: "refund_failed" };
    if (outcome.kind === "unreachable") return { ok: false, error: "invalid_state", reason: "payment_provider" };
    if (outcome.kind === "processing") return { ok: false, error: "invalid_state", reason: "payment_processing" };
    if (outcome.kind === "refunded") refund = outcome.refund;
  }
  const refundEntry = (orderCancelled: boolean) => ({
    action: "order.refund",
    entity: "order" as const,
    entityId: order.id,
    before: { paymentStatus: "PAID" },
    after: {
      paymentStatus: "REFUNDED",
      amount: refund?.amount ?? Number(order.total),
      currency: order.currency,
      provider: refund?.provider ?? null,
      refundReference: refund?.refundReference ?? null,
      ...(orderCancelled ? {} : { orderCancelled: false }),
    },
  });

  const run = () =>
    prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ status: OrderStatusCode; paymentStatus: PaymentStatusCode }[]>`SELECT status, paymentStatus FROM \`Order\` WHERE id = ${order.id} FOR UPDATE`;
      const current = locked[0];
      // After a provider refund the money is back: cancel unless the order reached a final status meanwhile.
      const applicable = current
        ? refund
          ? current.paymentStatus === "PAID" && current.status !== "DELIVERED" && current.status !== "CANCELLED"
          : current.status === order.status && current.paymentStatus === order.paymentStatus
        : false;
      if (!current || !applicable) throw new StatusChangeAbort({ ok: false, error: "conflict" });

      const at = await nextEventTime(tx, order.id, options.now ?? new Date());
      await tx.order.update({
        where: { id: order.id },
        data: { status: input.to, paymentStatus: effects.paymentStatus, ...(effects.markPaid ? { paidAt: at } : {}) },
      });
      await tx.orderEvent.create({ data: { orderId: order.id, status: input.to, createdAt: at } });

      let productIds: number[] = [];
      if (effects.restoreStock) {
        const items = await tx.orderItem.findMany({ where: { orderId: order.id }, select: { productId: true, variantId: true, quantity: true } });
        const byVariant = new Map<number, number>();
        for (const item of items) {
          if (item.variantId !== null) byVariant.set(item.variantId, (byVariant.get(item.variantId) ?? 0) + item.quantity);
        }
        // Ascending ids: the same lock order as placeOrder's stock updates. A deleted variant
        // (OrderItem.variantId set to null) has nothing to give back.
        for (const [variantId, quantity] of [...byVariant].sort((a, b) => a[0] - b[0])) {
          await tx.$executeRaw`UPDATE ProductVariant SET stock = stock + ${quantity} WHERE id = ${variantId}`;
        }
        // The units were counted as sold when the order was placed (every line, deleted variant or not).
        await adjustProductSoldCounts(tx, items, -1);
        productIds = [...new Set(items.map((item) => item.productId))];
      }
      if (effects.releasePromo && order.promoId !== null) {
        await tx.$executeRaw`UPDATE Promo SET usedCount = usedCount - 1 WHERE id = ${order.promoId} AND usedCount > 0`;
      }

      if (effects.refund) await writeAdminLog(tx, user, refundEntry(true));
      const changed = { status: current.status, paymentStatus: current.paymentStatus };
      const after = { status: input.to, paymentStatus: effects.paymentStatus, ...(effects.markPaid ? { paidAt: at } : {}) };
      if (stoppedPaymentRef !== null) {
        await writeAdminLog(tx, user, { action: "order.markPaid", entity: "order", entityId: order.id, before: changed, after: { ...after, stoppedPaymentRef } });
      } else {
        await writeAdminLog(tx, user, { action: "order.status", entity: "order", entityId: order.id, before: changed, after });
      }
      return { productIds, from: current.status };
    }, TRANSACTION_OPTIONS);

  let applied: { productIds: number[]; from: OrderStatusCode };
  try {
    try {
      applied = await run();
    } catch (error) {
      if (!isRetryableTransactionError(error)) throw error;
      applied = await run(); // one retry after a deadlock / write conflict
    }
  } catch (error) {
    if (refund) {
      const paidRef = refund.refundReference ?? "no reference";
      try {
        // A concurrent cancellation of the same order (same idempotency key, so the same provider refund)
        // already completed it and recorded the refund: nothing else to record.
        const latest = await prisma.order.findUnique({ where: { id: order.id }, select: { status: true, paymentStatus: true } });
        if (!(latest?.status === "CANCELLED" && latest.paymentStatus === "REFUNDED")) {
          // The money went back but the order could not be cancelled (it reached DELIVERED meanwhile, or the
          // write failed): the payment must not stay PAID, and the refund must be on record.
          console.error(`[admin] order ${order.number}: the payment was refunded (${paidRef}) but the order could not be cancelled`, error);
          const marked = await prisma.$transaction(async (tx) => {
            const { count } = await tx.order.updateMany({ where: { id: order.id, paymentStatus: "PAID" }, data: { paymentStatus: "REFUNDED" } });
            await writeAdminLog(tx, user, refundEntry(false));
            return count === 1;
          });
          if (marked) return { ok: false, error: "conflict", reason: "refunded_not_cancelled" };
        }
      } catch (logError) {
        console.error(`[admin] order ${order.number}: recording the refund (${paidRef}) failed`, logError);
      }
    }
    if (error instanceof StatusChangeAbort) return error.failure;
    throw error;
  }

  console.info(`[admin] order ${order.number}: ${applied.from} → ${input.to} by user ${user.id}`);
  if (effects.refund) {
    if (refund) {
      console.info(`[admin] order ${order.number}: ${refund.amount} ${refund.currency} refunded through ${refund.provider} (${refund.refundReference ?? "no reference"})`);
    } else {
      console.info(`[admin] order ${order.number}: payment marked REFUNDED without a provider refund (${order.paymentProvider ?? order.paymentMethod}); return the money outside the store`);
    }
  }
  return {
    ok: true,
    orderId: order.id,
    number: order.number,
    status: input.to,
    paymentStatus: effects.paymentStatus,
    stockRestored: effects.restoreStock,
    productIds: applied.productIds,
    refunded: effects.refund,
    refund,
    paidByCard: false,
  };
}

// ---------------------------------------------------------------------------
// Internal note (ADMIN)
// ---------------------------------------------------------------------------

export type UpdateOrderNoteResult = { ok: true; note: string | null } | AdminActionFailure<"not_found" | "conflict">;

/**
 * Replaces the staff-only note of order `number` ("" clears it). `previous` is
 * the note the form was loaded with; when the stored note differs (compared
 * byte for byte under a row lock) another admin edited it → conflict. A real
 * change is recorded as "order.note" in the same transaction.
 */
export async function updateOrderNote(user: StaffUser, input: { number: string; note: string; previous: string | null }): Promise<UpdateOrderNoteResult> {
  if (!isAdmin(user)) throw new AdminAccessError("forbidden", `seller account ${user.id} tried to edit the note of order ${input.number}`);
  const note = input.note.trim() === "" ? null : input.note.trim();
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: number; internalNote: string | null }[]>`SELECT id, internalNote FROM \`Order\` WHERE number = ${input.number} FOR UPDATE`;
    const row = rows[0];
    if (!row) return { ok: false, error: "not_found" } as const;
    const stored = row.internalNote === null || row.internalNote === "" ? null : row.internalNote;
    const previous = input.previous === null || input.previous.trim() === "" ? null : input.previous.trim();
    if ((stored === null ? null : stored.trim()) !== previous) return { ok: false, error: "conflict" } as const;
    const orderId = Number(row.id);
    await tx.order.update({ where: { id: orderId }, data: { internalNote: note } });
    if (stored !== note) {
      await writeAdminLog(tx, user, { action: "order.note", entity: "order", entityId: orderId, before: { internalNote: stored }, after: { internalNote: note } });
    }
    return { ok: true, note } as const;
  }, TRANSACTION_OPTIONS);
}
