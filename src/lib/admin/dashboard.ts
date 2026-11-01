/**
 * Admin dashboard numbers (server only), scoped to the staff user.
 *
 *   getDashboard(user, locale) → DashboardData
 *
 * Definitions (all days are UTC days, like the rest of the app):
 * - An order "counts" when its status is not CANCELLED. Unpaid card orders and
 *   cash orders count from the moment they are placed (createdAt).
 * - Every amount is in the base currency (DEFAULT_CURRENCY, USD). Orders are stored
 *   in their display currency (Order.currency) with the rate at placement
 *   (Order.exchangeRate = units per USD), so each amount is converted with ITS
 *   order's rate: USD = amount / exchangeRate (USD orders: rate 1). Rate changes
 *   after placement never change these numbers.
 * - Revenue (admin) = SUM(Order.total / Order.exchangeRate) of counted orders:
 *   goods after the promo code plus delivery, in USD.
 * - Revenue (seller) = SUM(unitPrice × quantity / Order.exchangeRate) of the
 *   seller's own lines in counted orders (no delivery, no promo share, no other
 *   sellers' lines); orders = counted orders containing at least one of their lines.
 * - Average order (page) = revenue30 / orders30, in USD.
 * - Latest orders show each order's own amount in its own currency (displayCurrency).
 * - "Last 30 days" = today and the 29 days before it; the delta compares it with
 *   the 30 days before that (null when that period had no revenue).
 * - New customers (admin only) = accounts with role CUSTOMER created in the period.
 * - Low stock = variants with stock below the store's lowStockThreshold (0 turns
 *   the warning off), in the user's product scope — the same rule as the products
 *   list filter lowStock=true.
 * - Best sellers ("by units sold, all time") = the top Product.soldCount in the
 *   user's product scope: the seeded figure plus the units of every placed order,
 *   given back when an order is cancelled (src/lib/orders.ts adjustProductSoldCounts)
 *   — the same number as the products list "Sold" column and the storefront
 *   bestseller / popular sorts.
 */
import { Prisma } from "@prisma/client";
import { DEFAULT_CURRENCY, type LocaleCode } from "@/config/site";
import { isAdmin, isUnlinkedSeller, orderItemScope, orderScope, productRelationScope, productScope, type StaffUser } from "@/lib/admin/access";
import { getModerationCounts, type ModerationCounts } from "@/lib/admin/moderation";
import { translationCompletion } from "@/lib/admin/translations";
import { pickTranslation, translationFilter } from "@/lib/i18n-db";
import type { DisplayCurrency } from "@/lib/money";
import { orderCurrencyResolver } from "@/lib/order-currency";
import type { OrderStatusCode } from "@/lib/order-types";
import { prisma } from "@/lib/prisma";
import { getStoreSettings } from "@/lib/settings";

export const DASHBOARD_DAYS = 30;
const DAY_MS = 86_400_000;
const LATEST_ORDERS = 10;
const TOP_PRODUCTS = 10;

export interface DailyPoint {
  /** UTC day "YYYY-MM-DD". */
  date: string;
  revenue: number;
  orders: number;
}

export interface DashboardOrder {
  number: string;
  createdAt: string;
  status: OrderStatusCode;
  recipientName: string;
  /** Admin: order total; seller: their lines' subtotal — in the order's own currency. */
  amount: number;
  currency: string;
  /** The order's snapshot currency (format `amount` with it). */
  displayCurrency: DisplayCurrency;
  /** Units (sellers: their own lines only). */
  itemsCount: number;
}

export interface DashboardProduct {
  id: number;
  sku: string;
  name: string;
  brand: string | null;
  imageUrl: string | null;
  thumbUrl: string | null;
  soldCount: number;
  price: number;
  isActive: boolean;
  rating: number;
  reviewsCount: number;
}

export interface DashboardLocaleCompletion {
  locale: LocaleCode;
  percent: number;
  missing: number;
  needsReview: number;
  isSource: boolean;
}

export interface DashboardData {
  /** Currency of every aggregate (revenue, chart): DEFAULT_CURRENCY (USD). */
  currency: string;
  /** ISO timestamp the numbers were computed at. */
  generatedAt: string;
  isAdmin: boolean;
  ordersToday: number;
  revenueToday: number;
  orders30: number;
  revenue30: number;
  revenuePrevious30: number;
  /** (revenue30 − previous) / previous; null when the previous period had no revenue. */
  revenueDelta: number | null;
  /** Null for sellers. */
  customers: { today: number; last30: number; previous30: number; delta: number | null } | null;
  lowStock: { threshold: number; variants: number; products: number; outOfStock: number };
  /** 30 points, oldest first; days without orders are zeros. */
  daily: DailyPoint[];
  latestOrders: DashboardOrder[];
  topProducts: DashboardProduct[];
  moderation: ModerationCounts;
  translations: { missing: number; needsReview: number; percent: number; locales: DashboardLocaleCompletion[] };
}

/** Start of the UTC day of `date`. */
export function utcDayStart(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

const dayKey = (date: Date): string => date.toISOString().slice(0, 10);

const deltaOf = (current: number, previous: number): number | null => (previous > 0 ? (current - previous) / previous : null);

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Days of the last 60 UTC days (oldest first); index 30..59 = the last 30 days, 59 = today. */
export function dashboardWindow(now: Date = new Date()): { today: Date; from30: Date; from60: Date; end: Date; days: string[] } {
  const today = utcDayStart(now);
  const from30 = new Date(today.getTime() - (DASHBOARD_DAYS - 1) * DAY_MS);
  const from60 = new Date(from30.getTime() - DASHBOARD_DAYS * DAY_MS);
  const end = new Date(today.getTime() + DAY_MS);
  const days: string[] = [];
  for (let time = from60.getTime(); time < end.getTime(); time += DAY_MS) days.push(dayKey(new Date(time)));
  return { today, from30, from60, end, days };
}

interface DayRow {
  day: string;
  orders: bigint | number;
  revenue: Prisma.Decimal | number | string | null;
}

/** Orders and revenue per UTC day in [from, end) for the user's scope (see the file header). */
async function dailyTotals(user: StaffUser, from: Date, end: Date): Promise<Map<string, { orders: number; revenue: number }>> {
  const result = new Map<string, { orders: number; revenue: number }>();
  if (isUnlinkedSeller(user)) return result;
  const rows = isAdmin(user)
    ? await prisma.$queryRaw<DayRow[]>(Prisma.sql`
        SELECT DATE_FORMAT(o.createdAt, '%Y-%m-%d') AS day,
               COUNT(*) AS orders,
               COALESCE(SUM(o.total / NULLIF(o.exchangeRate, 0)), 0) AS revenue
        FROM \`Order\` o
        WHERE o.status <> 'CANCELLED' AND o.createdAt >= ${from} AND o.createdAt < ${end}
        GROUP BY day`)
    : await prisma.$queryRaw<DayRow[]>(Prisma.sql`
        SELECT DATE_FORMAT(o.createdAt, '%Y-%m-%d') AS day,
               COUNT(DISTINCT o.id) AS orders,
               COALESCE(SUM(oi.unitPrice * oi.quantity / NULLIF(o.exchangeRate, 0)), 0) AS revenue
        FROM \`Order\` o
        JOIN \`OrderItem\` oi ON oi.orderId = o.id
        JOIN \`Product\` p ON p.id = oi.productId
        WHERE o.status <> 'CANCELLED' AND o.createdAt >= ${from} AND o.createdAt < ${end} AND p.sellerId = ${user.sellerId}
        GROUP BY day`);
  for (const row of rows) result.set(row.day, { orders: Number(row.orders), revenue: round2(Number(row.revenue ?? 0)) });
  return result;
}

async function latestOrders(user: StaffUser): Promise<DashboardOrder[]> {
  const admin = isAdmin(user);
  const orders = await prisma.order.findMany({
    where: orderScope(user),
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: LATEST_ORDERS,
    select: {
      number: true,
      createdAt: true,
      status: true,
      recipientName: true,
      total: true,
      currency: true,
      exchangeRate: true,
      items: { where: orderItemScope(user), select: { unitPrice: true, quantity: true } },
    },
  });
  const currencyOf = await orderCurrencyResolver();
  return orders.map((order) => ({
    number: order.number,
    createdAt: order.createdAt.toISOString(),
    status: order.status,
    recipientName: order.recipientName,
    amount: admin ? Number(order.total) : round2(order.items.reduce((sum, item) => sum + Number(item.unitPrice) * item.quantity, 0)),
    currency: order.currency,
    displayCurrency: currencyOf(order),
    itemsCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
  }));
}

async function topProducts(user: StaffUser, locale: LocaleCode): Promise<DashboardProduct[]> {
  const rows = await prisma.product.findMany({
    where: productScope(user),
    orderBy: [{ soldCount: "desc" }, { id: "asc" }],
    take: TOP_PRODUCTS,
    select: {
      id: true,
      sku: true,
      soldCount: true,
      salePrice: true,
      isActive: true,
      rating: true,
      reviewsCount: true,
      translations: { where: translationFilter(locale), select: { locale: true, name: true } },
      brand: { select: { translations: { where: translationFilter(locale), select: { locale: true, name: true } } } },
      images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true, thumbUrl: true } },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    sku: row.sku,
    name: pickTranslation(row.translations, locale)?.name ?? row.sku,
    brand: row.brand ? (pickTranslation(row.brand.translations, locale)?.name ?? null) : null,
    imageUrl: row.images[0]?.url ?? null,
    thumbUrl: row.images[0]?.thumbUrl ?? null,
    soldCount: row.soldCount,
    price: Number(row.salePrice),
    isActive: row.isActive,
    rating: Number(row.rating),
    reviewsCount: row.reviewsCount,
  }));
}

async function lowStock(user: StaffUser): Promise<DashboardData["lowStock"]> {
  const { lowStockThreshold: threshold } = await getStoreSettings();
  if (threshold <= 0) {
    const outOfStock = await prisma.productVariant.count({ where: { AND: [productRelationScope(user), { stock: { lte: 0 } }] } });
    return { threshold, variants: 0, products: 0, outOfStock };
  }
  const [variants, products, outOfStock] = await Promise.all([
    prisma.productVariant.count({ where: { AND: [productRelationScope(user), { stock: { lt: threshold } }] } }),
    prisma.product.count({ where: { AND: [productScope(user), { variants: { some: { stock: { lt: threshold } } } }] } }),
    prisma.productVariant.count({ where: { AND: [productRelationScope(user), { stock: { lte: 0 } }] } }),
  ]);
  return { threshold, variants, products, outOfStock };
}

async function newCustomers(today: Date, from30: Date, from60: Date, end: Date): Promise<NonNullable<DashboardData["customers"]>> {
  const count = (gte: Date, lt: Date) => prisma.user.count({ where: { role: "CUSTOMER", createdAt: { gte, lt } } });
  const [todayCount, last30, previous30] = await Promise.all([count(today, end), count(from30, end), count(from60, from30)]);
  return { today: todayCount, last30, previous30, delta: deltaOf(last30, previous30) };
}

/** Everything the dashboard page shows, in the user's scope. */
export async function getDashboard(user: StaffUser, locale: LocaleCode, now: Date = new Date()): Promise<DashboardData> {
  const window = dashboardWindow(now);
  const admin = isAdmin(user);
  const [byDay, latest, top, stock, moderation, completion, customers] = await Promise.all([
    dailyTotals(user, window.from60, window.end),
    latestOrders(user),
    topProducts(user, locale),
    lowStock(user),
    getModerationCounts(user),
    translationCompletion(user),
    admin ? newCustomers(window.today, window.from30, window.from60, window.end) : Promise.resolve(null),
  ]);

  const points = window.days.map((date) => ({ date, revenue: byDay.get(date)?.revenue ?? 0, orders: byDay.get(date)?.orders ?? 0 }));
  const previous = points.slice(0, DASHBOARD_DAYS);
  const daily = points.slice(DASHBOARD_DAYS);
  const sum = (list: DailyPoint[], key: "revenue" | "orders") => round2(list.reduce((total, point) => total + point[key], 0));
  const revenue30 = sum(daily, "revenue");
  const revenuePrevious30 = sum(previous, "revenue");
  const todayPoint = daily[daily.length - 1];

  return {
    currency: DEFAULT_CURRENCY,
    generatedAt: now.toISOString(),
    isAdmin: admin,
    ordersToday: todayPoint?.orders ?? 0,
    revenueToday: todayPoint?.revenue ?? 0,
    orders30: sum(daily, "orders"),
    revenue30,
    revenuePrevious30,
    revenueDelta: deltaOf(revenue30, revenuePrevious30),
    customers,
    lowStock: stock,
    daily,
    latestOrders: latest,
    topProducts: top,
    moderation,
    translations: {
      missing: completion.missingCount,
      needsReview: completion.needsReviewCount,
      percent: completion.percent,
      locales: completion.locales.map((entry) => ({
        locale: entry.locale,
        percent: entry.percent,
        missing: entry.missing,
        needsReview: entry.needsReview,
        isSource: entry.isSource,
      })),
    },
  };
}
