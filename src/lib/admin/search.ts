/**
 * Admin global search (server only), behind GET /api/admin/search.
 *
 *   adminSearch(user, query, locale) → { query, orders, products, customers }
 *
 * - Orders: exact number ("2026-000001", "#2026-1" is padded), otherwise (admins
 *   only) the recipient's or the account's email / phone containing the query
 *   (phones compared without spaces, dashes and brackets). Newest first.
 * - Products: SKU or the name in the admin locale (or English) containing the
 *   query; an exact SKU comes first, then best sellers.
 * - Customers (admins only): name, email or phone containing the query.
 *
 * Seller accounts are scoped with orderScope / productScope and never get
 * customers. LIKE wildcards in the query are escaped; matching follows the
 * column collation (case- and accent-insensitive), which is fine for search
 * but never for identity checks.
 */
import type { Prisma } from "@prisma/client";
import {
  ADMIN_SEARCH_LIMIT,
  normalizeAdminSearchQuery,
  type AdminSearchCustomer,
  type AdminSearchOrder,
  type AdminSearchProduct,
  type AdminSearchResults,
} from "@/components/admin/shell/search-shared";
import { adminRoutes } from "@/components/admin/shell/nav";
import type { LocaleCode } from "@/config/site";
import { isAdmin, orderScope, productScope, type StaffUser } from "@/lib/admin/access";
import { pickTranslation, toDbLocale, translationFilter } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";

const ORDER_NUMBER = /^#?\s*(\d{4})-(\d{1,6})$/;
const PHONE_LIKE = /^\+?\d{3,20}$/;

/** Escapes LIKE wildcards (Prisma passes `contains` values through unescaped). */
const likeValue = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

/** "2026-12" / "#2026-000012" → "2026-000012"; null when the query is not an order number. */
export function parseOrderNumber(query: string): string | null {
  const match = ORDER_NUMBER.exec(query.trim());
  return match ? `${match[1]}-${match[2].padStart(6, "0")}` : null;
}

/** Digits (and a leading +) of a phone-like query, e.g. "+1 (555) 010-0003" → "+15550100003"; else null. */
export function phoneDigits(query: string): string | null {
  const digits = query.replace(/[\s().-]/g, "");
  return PHONE_LIKE.test(digits) ? digits : null;
}

async function searchOrders(user: StaffUser, query: string, limit: number): Promise<AdminSearchOrder[]> {
  const number = parseOrderNumber(query);
  const conditions: Prisma.OrderWhereInput[] = [];
  if (number) {
    conditions.push({ number });
  } else if (isAdmin(user)) {
    // Contact search is admin-only, like the orders list (searchWhere in orders.ts): sellers never
    // see customer emails or phones, so they must not be able to confirm one by searching for it.
    if (!/\s/.test(query)) {
      const email = likeValue(query);
      conditions.push({ recipientEmail: { contains: email } }, { user: { email: { contains: email } } });
    }
    const phone = phoneDigits(query);
    if (phone) {
      const value = likeValue(phone);
      conditions.push({ recipientPhone: { contains: value } }, { user: { phone: { contains: value } } });
    }
  }
  if (conditions.length === 0) return [];

  const orders = await prisma.order.findMany({
    where: { AND: [orderScope(user), { OR: conditions }] },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    select: { number: true, status: true, createdAt: true, recipientName: true },
  });
  return orders.map((order) => ({
    number: order.number,
    status: order.status,
    createdAt: order.createdAt.toISOString(),
    recipientName: order.recipientName,
    href: adminRoutes.order(order.number),
  }));
}

async function searchProducts(user: StaffUser, query: string, locale: LocaleCode, limit: number): Promise<AdminSearchProduct[]> {
  const value = likeValue(query);
  const locales = [...new Set([toDbLocale(locale), toDbLocale("en")])];
  const select = {
    id: true,
    sku: true,
    isActive: true,
    translations: { where: translationFilter(locale), select: { locale: true, name: true } },
    brand: { select: { translations: { where: translationFilter(locale), select: { locale: true, name: true } } } },
    images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true, thumbUrl: true } },
  } satisfies Prisma.ProductSelect;

  const scope = productScope(user);
  const [exact, matches] = await Promise.all([
    /\s/.test(query) ? Promise.resolve(null) : prisma.product.findFirst({ where: { AND: [scope, { sku: query }] }, select }),
    prisma.product.findMany({
      where: {
        AND: [
          scope,
          { OR: [{ sku: { contains: value } }, { translations: { some: { locale: { in: locales }, name: { contains: value } } } }] },
        ],
      },
      orderBy: [{ isActive: "desc" }, { soldCount: "desc" }, { id: "asc" }],
      take: limit,
      select,
    }),
  ]);

  const rows = exact ? [exact, ...matches.filter((product) => product.id !== exact.id)] : matches;
  return rows.slice(0, limit).map((product) => {
    const image = product.images[0];
    return {
      id: product.id,
      sku: product.sku,
      name: pickTranslation(product.translations, locale)?.name ?? product.sku,
      brandName: product.brand ? (pickTranslation(product.brand.translations, locale)?.name ?? null) : null,
      imageUrl: image ? (image.thumbUrl ?? image.url) : null,
      isActive: product.isActive,
      href: adminRoutes.product(product.id),
    };
  });
}

async function searchCustomers(query: string, limit: number): Promise<AdminSearchCustomer[]> {
  const value = likeValue(query);
  const conditions: Prisma.UserWhereInput[] = [{ name: { contains: value } }];
  if (!/\s/.test(query)) conditions.push({ email: { contains: value } });
  const phone = phoneDigits(query);
  if (phone) conditions.push({ phone: { contains: likeValue(phone) } });

  const users = await prisma.user.findMany({
    where: { OR: conditions },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    select: { id: true, name: true, email: true, phone: true, role: true, isBlocked: true },
  });
  return users.map((user) => ({ ...user, href: adminRoutes.customer(user.id) }));
}

/**
 * Searches orders, products and (admins only) customers for the staff user.
 * `query` is normalised with normalizeAdminSearchQuery; a query that is too
 * short returns empty groups without touching the database.
 */
export async function adminSearch(
  user: StaffUser,
  query: string,
  locale: LocaleCode,
  limit: number = ADMIN_SEARCH_LIMIT,
): Promise<AdminSearchResults> {
  const normalized = normalizeAdminSearchQuery(query);
  if (!normalized) return { query: query.trim(), orders: [], products: [], customers: [] };
  const take = Math.min(Math.max(1, Math.trunc(limit)), 20);
  const [orders, products, customers] = await Promise.all([
    searchOrders(user, normalized, take),
    searchProducts(user, normalized, locale, take),
    isAdmin(user) ? searchCustomers(normalized, take) : Promise.resolve([]),
  ]);
  return { query: normalized, orders, products, customers };
}
