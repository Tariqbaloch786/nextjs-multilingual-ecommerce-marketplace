/**
 * Admin customers (server only; every function is ADMIN-only — callers use
 * requireAdminPage / requireAdminAction first, and the write functions check
 * the actor's role again inside their transaction).
 *
 *   listAdminCustomers(params)            → the customers table (all accounts: customers, sellers, admins)
 *   getAdminCustomer(id, locale)          → the customer page: profile, orders, addresses, reviews, counts
 *   listSellerOptions(locale)             → sellers to link a SELLER account to
 *   setCustomerBlocked(actor, input)      → block / unblock (not yourself, never the last active admin)
 *   changeCustomerRole(actor, input)      → CUSTOMER | SELLER (+ linked seller) | ADMIN (not your own, never the last active admin)
 *
 * Blocked accounts are signed out at once: getSessionUser() treats them as
 * signed out and sign-in refuses them (F1). A role change applies to the admin
 * immediately (roles are re-read from the database on every admin request) and
 * reaches the session token within 5 minutes.
 *
 * "Last active admin" is checked under row locks: the actor, the target and
 * every admin are locked (ascending ids) and re-read with a locking read, so
 * two admins demoting or blocking each other at the same time cannot both win
 * and leave the store without an administrator.
 *
 * Audit: user.block / user.unblock ({ isBlocked }) and user.role ({ role, sellerId }),
 * written in the change's transaction; refused or no-op changes leave no entry.
 * Money: "spent" is in USD (each order's total / its exchangeRate snapshot).
 */
import { Prisma, type UserRole } from "@prisma/client";
import type { CustomersTableConfig, UserRoleCode } from "@/components/admin/customers/table-config";
import { DEFAULT_CURRENCY, type LocaleCode } from "@/config/site";
import { AdminAccessError, isAdmin, type StaffUser } from "@/lib/admin/access";
import { diffEntry, writeAdminLog, writeAdminLogs } from "@/lib/admin/audit";
import type { AdminActionFailure } from "@/lib/admin/action-result";
import { phoneDigits } from "@/lib/admin/search";
import { dateRangeBounds, resolvePage, type TableParams } from "@/lib/admin/table-params";
import { listUserAddresses, type AddressDto } from "@/lib/addresses";
import { fromDbLocale, pickTranslation, translationFilter } from "@/lib/i18n-db";
import type { OrderStatusCode, PaymentMethodCode, PaymentStatusCode } from "@/lib/order-types";
import { prisma } from "@/lib/prisma";

type Tx = Prisma.TransactionClient;

const TRANSACTION_OPTIONS = { maxWait: 5_000, timeout: 15_000 } as const;
const round2 = (value: number): number => Math.round(value * 100) / 100;
const likeValue = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

export interface AdminCustomerRow {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  role: UserRoleCode;
  isBlocked: boolean;
  createdAt: string;
  ordersCount: number;
  /** Sum of the account's non-cancelled order totals converted to USD (total / exchangeRate), in `currency`. */
  spent: number;
}

export interface AdminCustomerList {
  rows: AdminCustomerRow[];
  total: number;
  page: number;
  pageCount: number;
  /** Currency of `spent`: the base currency (USD); orders keep their own currency snapshot. */
  currency: string;
}

export function adminCustomersWhere(params: TableParams<CustomersTableConfig>): Prisma.UserWhereInput {
  const { filters } = params;
  const and: Prisma.UserWhereInput[] = [];
  if (filters.role.length > 0) and.push({ role: { in: filters.role } });
  if (filters.blocked !== null) and.push({ isBlocked: filters.blocked });
  const joined = dateRangeBounds(filters.joined);
  if (joined.gte || joined.lt) and.push({ createdAt: joined });
  if (params.q) {
    const value = likeValue(params.q);
    const conditions: Prisma.UserWhereInput[] = [{ name: { contains: value } }];
    if (!/\s/.test(params.q)) conditions.push({ email: { contains: value } });
    const phone = phoneDigits(params.q);
    if (phone) conditions.push({ phone: { contains: likeValue(phone) } });
    and.push({ OR: conditions });
  }
  return { AND: and };
}

const ROW_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  isBlocked: true,
  createdAt: true,
  _count: { select: { orders: true } },
} satisfies Prisma.UserSelect;

type CustomerListRow = Prisma.UserGetPayload<{ select: typeof ROW_SELECT }>;

/**
 * USD spent per user: the non-cancelled order totals, each converted back to USD with the
 * rate snapshotted on the order (total / exchangeRate; USD orders have rate 1). Same rule
 * as the orders list: CANCELLED orders do not count.
 */
async function spentByUser(userIds: readonly number[]): Promise<Map<number, number>> {
  const ids = [...new Set(userIds)].filter((id) => Number.isSafeInteger(id) && id > 0);
  if (ids.length === 0) return new Map();
  const rows = await prisma.$queryRaw<{ userId: number; spent: unknown }[]>`
    SELECT userId, SUM(total / NULLIF(exchangeRate, 0)) AS spent
    FROM \`Order\`
    WHERE userId IN (${Prisma.join(ids)}) AND status <> 'CANCELLED'
    GROUP BY userId`;
  return new Map(rows.map((row) => [Number(row.userId), round2(Number(String(row.spent ?? 0)) || 0)]));
}

/** One page of the customers table (ADMIN only; the caller guards). */
export async function listAdminCustomers(params: TableParams<CustomersTableConfig>): Promise<AdminCustomerList> {
  const where = adminCustomersWhere(params);
  const dir = params.sort.desc ? "desc" : "asc";
  let rows: CustomerListRow[];
  let spent: Map<number, number>;
  let total: number;
  let page: number;
  let pageCount: number;

  if (params.sort.id === "spent") {
    // Prisma cannot order users by an aggregate of a filtered relation: sum per user, sort, then page.
    const ids = (await prisma.user.findMany({ where, select: { id: true } })).map((row) => row.id);
    spent = await spentByUser(ids);
    const ordered = [...ids].sort((a, b) => {
      const diff = (spent.get(a) ?? 0) - (spent.get(b) ?? 0);
      return diff === 0 ? b - a : dir === "desc" ? -diff : diff;
    });
    total = ordered.length;
    const resolved = resolvePage(params, total);
    page = resolved.page;
    pageCount = resolved.pageCount;
    const pageIds = ordered.slice(resolved.skip, resolved.skip + resolved.take);
    const found = await prisma.user.findMany({ where: { id: { in: pageIds } }, select: ROW_SELECT });
    const byId = new Map(found.map((row) => [row.id, row]));
    rows = pageIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
  } else {
    total = await prisma.user.count({ where });
    const resolved = resolvePage(params, total);
    page = resolved.page;
    pageCount = resolved.pageCount;
    const orderBy: Prisma.UserOrderByWithRelationInput[] =
      params.sort.id === "orders" ? [{ orders: { _count: dir } }, { id: dir }] : [{ createdAt: dir }, { id: dir }];
    rows = await prisma.user.findMany({ where, orderBy, skip: resolved.skip, take: resolved.take, select: ROW_SELECT });
    spent = await spentByUser(rows.map((row) => row.id));
  }

  return {
    total,
    page,
    pageCount,
    currency: DEFAULT_CURRENCY,
    rows: rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      role: row.role,
      isBlocked: row.isBlocked,
      createdAt: row.createdAt.toISOString(),
      ordersCount: row._count.orders,
      spent: spent.get(row.id) ?? 0,
    })),
  };
}

// ---------------------------------------------------------------------------
// Detail
// ---------------------------------------------------------------------------

export type ReviewModerationState = "pending" | "approved" | "hidden";

export interface AdminCustomerOrder {
  number: string;
  createdAt: string;
  status: OrderStatusCode;
  paymentMethod: PaymentMethodCode;
  paymentStatus: PaymentStatusCode;
  currency: string;
  total: number;
  itemsCount: number;
}

export interface AdminCustomerReview {
  id: number;
  productId: number;
  productName: string;
  brandName: string | null;
  rating: number;
  text: string | null;
  locale: LocaleCode;
  state: ReviewModerationState;
  hasStoreReply: boolean;
  createdAt: string;
}

export interface AdminCustomerDetail {
  id: number;
  name: string | null;
  email: string | null;
  emailVerified: string | null;
  phone: string | null;
  phoneVerified: string | null;
  role: UserRoleCode;
  preferredLocale: LocaleCode | null;
  isBlocked: boolean;
  blockedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** For SELLER accounts: the storefront seller the account manages. */
  seller: { id: number; name: string } | null;
  /** OAuth providers linked to the account (e.g. "google"). */
  linkedProviders: string[];
  ordersCount: number;
  spent: number;
  currency: string;
  /** Latest orders (at most CUSTOMER_ORDERS_SHOWN). */
  orders: AdminCustomerOrder[];
  addresses: AddressDto[];
  reviewsCount: number;
  /** Latest reviews in every moderation state (at most CUSTOMER_REVIEWS_SHOWN). */
  reviews: AdminCustomerReview[];
  questionsCount: number;
  favoritesCount: number;
  cartItemsCount: number;
}

export const CUSTOMER_ORDERS_SHOWN = 20;
export const CUSTOMER_REVIEWS_SHOWN = 20;

function moderationState(review: { isApproved: boolean; moderatedAt: Date | null }): ReviewModerationState {
  if (review.isApproved) return "approved";
  return review.moderatedAt === null ? "pending" : "hidden";
}

/** Everything the customer page shows, or null when the account does not exist (ADMIN only; the caller guards). */
export async function getAdminCustomer(id: number, locale: LocaleCode): Promise<AdminCustomerDetail | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      email: true,
      emailVerified: true,
      phone: true,
      phoneVerified: true,
      role: true,
      preferredLocale: true,
      isBlocked: true,
      blockedAt: true,
      createdAt: true,
      updatedAt: true,
      seller: { select: { id: true, translations: { where: translationFilter(locale), select: { locale: true, name: true } } } },
      accounts: { select: { provider: true } },
      cart: { select: { _count: { select: { items: true } } } },
      _count: { select: { orders: true, reviews: true, questions: true, favorites: true } },
    },
  });
  if (!user) return null;

  const [orders, spent, addresses, reviews] = await Promise.all([
    prisma.order.findMany({
      where: { userId: id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: CUSTOMER_ORDERS_SHOWN,
      select: {
        number: true,
        createdAt: true,
        status: true,
        paymentMethod: true,
        paymentStatus: true,
        currency: true,
        total: true,
        items: { select: { quantity: true } },
      },
    }),
    spentByUser([id]),
    listUserAddresses(id),
    prisma.review.findMany({
      where: { userId: id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: CUSTOMER_REVIEWS_SHOWN,
      select: {
        id: true,
        productId: true,
        rating: true,
        text: true,
        locale: true,
        isApproved: true,
        moderatedAt: true,
        storeReply: true,
        createdAt: true,
        product: {
          select: {
            sku: true,
            translations: { where: translationFilter(locale), select: { locale: true, name: true } },
            brand: { select: { translations: { where: translationFilter(locale), select: { locale: true, name: true } } } },
          },
        },
      },
    }),
  ]);

  const sellerName = user.seller ? (pickTranslation(user.seller.translations, locale)?.name ?? null) : null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified?.toISOString() ?? null,
    phone: user.phone,
    phoneVerified: user.phoneVerified?.toISOString() ?? null,
    role: user.role,
    preferredLocale: user.preferredLocale ? fromDbLocale(user.preferredLocale) : null,
    isBlocked: user.isBlocked,
    blockedAt: user.blockedAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
    seller: user.seller ? { id: user.seller.id, name: sellerName ?? String(user.seller.id) } : null,
    linkedProviders: [...new Set(user.accounts.map((account) => account.provider))].sort(),
    ordersCount: user._count.orders,
    spent: spent.get(id) ?? 0,
    currency: DEFAULT_CURRENCY,
    orders: orders.map((order) => ({
      number: order.number,
      createdAt: order.createdAt.toISOString(),
      status: order.status,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      currency: order.currency,
      total: Number(order.total),
      itemsCount: order.items.reduce((sum, item) => sum + item.quantity, 0),
    })),
    addresses,
    reviewsCount: user._count.reviews,
    reviews: reviews.map((review) => ({
      id: review.id,
      productId: review.productId,
      productName: pickTranslation(review.product.translations, locale)?.name ?? review.product.sku,
      brandName: review.product.brand ? (pickTranslation(review.product.brand.translations, locale)?.name ?? null) : null,
      rating: review.rating,
      text: review.text,
      locale: fromDbLocale(review.locale),
      state: moderationState(review),
      hasStoreReply: Boolean(review.storeReply),
      createdAt: review.createdAt.toISOString(),
    })),
    questionsCount: user._count.questions,
    favoritesCount: user._count.favorites,
    cartItemsCount: user.cart?._count.items ?? 0,
  };
}

/** Name and identifiers of account `id` (orders list chip), or null (ADMIN only; the caller guards). */
export async function getCustomerContact(id: number): Promise<{ id: number; name: string | null; email: string | null; phone: string | null } | null> {
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return prisma.user.findUnique({ where: { id }, select: { id: true, name: true, email: true, phone: true } });
}

export interface SellerOption {
  id: number;
  name: string;
}

/** Every seller (name in `locale`, English fallback), sorted by name, for the SELLER role link. */
export async function listSellerOptions(locale: LocaleCode): Promise<SellerOption[]> {
  const sellers = await prisma.seller.findMany({
    select: { id: true, translations: { where: translationFilter(locale), select: { locale: true, name: true } } },
    orderBy: { id: "asc" },
  });
  return sellers
    .map((seller) => ({ id: seller.id, name: pickTranslation(seller.translations, locale)?.name ?? `#${seller.id}` }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}

// ---------------------------------------------------------------------------
// Writes: block / unblock, role
// ---------------------------------------------------------------------------

/**
 * Why a customer change was refused (with error "invalid_state"):
 *   self       → admins cannot block, unblock or change the role of their own account
 *   last_admin → the change would leave no active (not blocked) administrator
 */
export type CustomerChangeReason = "self" | "last_admin";

export type CustomerChangeFailure = AdminActionFailure<"not_found" | "invalid_state" | "validation" | "forbidden"> & { reason?: CustomerChangeReason };

export type CustomerChangeResult =
  | { ok: true; id: number; role: UserRoleCode; sellerId: number | null; isBlocked: boolean; changed: boolean }
  | CustomerChangeFailure;

/** Error key for a SELLER role without (or with an unknown) seller. */
export const SELLER_REQUIRED_ERROR = "admin.customers.errors.sellerRequired";
export const SELLER_UNKNOWN_ERROR = "admin.customers.errors.sellerUnknown";

interface LockedUser {
  id: number;
  role: UserRole;
  isBlocked: boolean;
  sellerId: number | null;
}

class CustomerChangeAbort extends Error {
  constructor(readonly failure: CustomerChangeFailure) {
    super(failure.error);
    this.name = "CustomerChangeAbort";
  }
}

const isActiveAdmin = (user: LockedUser): boolean => user.role === "ADMIN" && !user.isBlocked;

/**
 * Locks the actor, the target and every administrator (ascending ids, so
 * concurrent changes serialise instead of deadlocking) and returns their
 * CURRENT rows (a locking read sees the latest committed values). Throws
 * forbidden when the actor is no longer an active admin and not_found when
 * the target does not exist.
 */
async function lockForChange(tx: Tx, actorId: number, targetId: number, adminIds: readonly number[]): Promise<{ target: LockedUser; activeAdmins: LockedUser[] }> {
  const ids = [...new Set([actorId, targetId, ...adminIds])].sort((a, b) => a - b);
  const rows = await tx.$queryRaw<{ id: number; role: UserRole; isBlocked: number | boolean; sellerId: number | null }[]>`
    SELECT id, role, isBlocked, sellerId FROM \`User\` WHERE id IN (${Prisma.join(ids)}) ORDER BY id FOR UPDATE`;
  const users: LockedUser[] = rows.map((row) => ({
    id: Number(row.id),
    role: row.role,
    isBlocked: Boolean(Number(row.isBlocked)),
    sellerId: row.sellerId === null ? null : Number(row.sellerId),
  }));
  const actor = users.find((user) => user.id === actorId);
  if (!actor || !isActiveAdmin(actor)) throw new AdminAccessError("forbidden", `user ${actorId} is no longer an active admin`);
  const target = users.find((user) => user.id === targetId);
  if (!target) throw new CustomerChangeAbort({ ok: false, error: "not_found" });
  return { target, activeAdmins: users.filter(isActiveAdmin) };
}

async function runChange(actor: StaffUser, targetId: number, apply: (tx: Tx, target: LockedUser, activeAdmins: LockedUser[]) => Promise<CustomerChangeResult>): Promise<CustomerChangeResult> {
  if (!isAdmin(actor)) throw new AdminAccessError("forbidden", `seller account ${actor.id} tried to change user ${targetId}`);
  if (!Number.isSafeInteger(targetId) || targetId <= 0) return { ok: false, error: "not_found" };
  if (targetId === actor.id) return { ok: false, error: "invalid_state", reason: "self" };
  const adminIds = (await prisma.user.findMany({ where: { role: "ADMIN" }, select: { id: true } })).map((row) => row.id);
  try {
    return await prisma.$transaction(async (tx) => {
      const { target, activeAdmins } = await lockForChange(tx, actor.id, targetId, adminIds);
      return apply(tx, target, activeAdmins);
    }, TRANSACTION_OPTIONS);
  } catch (error) {
    if (error instanceof CustomerChangeAbort) return error.failure;
    throw error;
  }
}

/** True when the change takes `target` out of the active admins and nobody else would be left. */
const wouldRemoveLastAdmin = (target: LockedUser, activeAdmins: readonly LockedUser[], stillActiveAdmin: boolean): boolean =>
  isActiveAdmin(target) && !stillActiveAdmin && activeAdmins.filter((user) => user.id !== target.id).length === 0;

/** Blocks or unblocks account `id`. Not yourself; never the last active admin. */
export async function setCustomerBlocked(actor: StaffUser, input: { id: number; blocked: boolean }): Promise<CustomerChangeResult> {
  return runChange(actor, input.id, async (tx, target, activeAdmins) => {
    const unchanged = { ok: true as const, id: target.id, role: target.role, sellerId: target.sellerId, isBlocked: target.isBlocked, changed: false };
    if (target.isBlocked === input.blocked) return unchanged;
    if (input.blocked && wouldRemoveLastAdmin(target, activeAdmins, false)) return { ok: false, error: "invalid_state", reason: "last_admin" };
    await tx.user.update({
      where: { id: target.id },
      data: input.blocked ? { isBlocked: true, blockedAt: new Date() } : { isBlocked: false, blockedAt: null },
    });
    await writeAdminLog(tx, actor, {
      action: input.blocked ? "user.block" : "user.unblock",
      entity: "user",
      entityId: target.id,
      before: { isBlocked: target.isBlocked },
      after: { isBlocked: input.blocked },
    });
    console.info(`[admin] user ${target.id} ${input.blocked ? "blocked" : "unblocked"} by user ${actor.id}`);
    return { ...unchanged, isBlocked: input.blocked, changed: true };
  });
}

/**
 * Sets the role of account `id`. SELLER needs `sellerId` (an existing seller:
 * validation error on "sellerId" otherwise); any other role clears the seller
 * link. Not your own account; never removes the last active admin.
 */
export async function changeCustomerRole(actor: StaffUser, input: { id: number; role: UserRoleCode; sellerId?: number | null }): Promise<CustomerChangeResult> {
  if (input.role === "SELLER" && (input.sellerId === undefined || input.sellerId === null)) {
    // Checked before any lookup so the form gets its field error even for a stale id.
    if (!isAdmin(actor)) throw new AdminAccessError("forbidden", `seller account ${actor.id} tried to change user ${input.id}`);
    return { ok: false, error: "validation", fieldErrors: { sellerId: SELLER_REQUIRED_ERROR } };
  }
  return runChange(actor, input.id, async (tx, target, activeAdmins) => {
    const sellerId = input.role === "SELLER" ? (input.sellerId ?? null) : null;
    const unchanged = { ok: true as const, id: target.id, role: target.role, sellerId: target.sellerId, isBlocked: target.isBlocked, changed: false };
    if (target.role === input.role && target.sellerId === sellerId) return unchanged;
    if (wouldRemoveLastAdmin(target, activeAdmins, input.role === "ADMIN")) return { ok: false, error: "invalid_state", reason: "last_admin" };
    if (sellerId !== null && !(await tx.seller.findUnique({ where: { id: sellerId }, select: { id: true } }))) {
      return { ok: false, error: "validation", fieldErrors: { sellerId: SELLER_UNKNOWN_ERROR } };
    }
    await tx.user.update({ where: { id: target.id }, data: { role: input.role, sellerId } });
    await writeAdminLogs(tx, actor, [
      diffEntry({ action: "user.role", entity: "user", entityId: target.id }, { role: target.role, sellerId: target.sellerId }, { role: input.role, sellerId }),
    ]);
    console.info(`[admin] user ${target.id}: role ${target.role}${target.sellerId ? `/${target.sellerId}` : ""} → ${input.role}${sellerId ? `/${sellerId}` : ""} by user ${actor.id}`);
    return { ...unchanged, role: input.role, sellerId, changed: true };
  });
}
