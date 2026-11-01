/**
 * Merges a guest's localStorage cart / favorites into the database right
 * after sign-in (server only; called by `mergeGuestData` in
 * src/actions/user-cart.ts).
 *
 * The whole merge (cart lines AND favorites) is one transaction that first
 * locks the user's row, so it is all-or-nothing and concurrent merges / order
 * placements for the same user are serialised. Lines are written with an
 * atomic UPDATE / INSERT IGNORE pair (mergeCartLine), so a concurrent cartAdd
 * cannot make the merge fail on the unique index; a unique-key or deadlock
 * error still gets one retry of the whole transaction.
 *
 * Guest lines are normalised first: `variantId: null` becomes the product's
 * first in-stock variant (dropped when none is in stock or the product has no
 * variants), unknown/inactive products, foreign variants and out-of-stock
 * variants are dropped, duplicate keys are collapsed, and quantities are
 * capped at the variant stock and 99.
 *
 * After a merge the client should REPLACE its local cart/favorites with the
 * returned server state: merging the same guest cart twice adds the
 * quantities twice.
 */
import { Prisma } from "@prisma/client";
import {
  activeProductIds,
  getDbCart,
  getFavoriteIds,
  lockCartId,
  MAX_CART_QUANTITY,
  mergeCartLine,
  resolveCartVariant,
  type DbCartItem,
} from "@/lib/cart-db";
import { prisma } from "@/lib/prisma";

export interface GuestCartItem {
  productId: number;
  variantId: number | null;
  quantity: number;
  /** Checkbox state on the cart page (defaults to selected). */
  selected?: boolean;
  /** Last price the guest saw (change notices only; never used for totals). */
  priceSeen?: number | null;
}

type Tx = Prisma.TransactionClient;

const TRANSACTION_OPTIONS = { maxWait: 5_000, timeout: 15_000 } as const;

const isRetryable = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034");

/** Runs `work` in one transaction; retries once after a unique-key conflict or a deadlock. */
async function withRetry<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await prisma.$transaction(work, TRANSACTION_OPTIONS);
  } catch (error) {
    if (!isRetryable(error)) throw error;
    return prisma.$transaction(work, TRANSACTION_OPTIONS);
  }
}

/** Locks the user's row (serialises merges, placeOrder and address writes for the user); false when the user is gone. */
async function lockUser(tx: Tx, userId: number): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`;
  return rows.length > 0;
}

interface PlannedLine {
  productId: number;
  variantId: number;
  quantity: number;
  limit: number;
  selected: boolean;
  priceSeen: number | null;
}

/** Normalises and collapses guest lines against current products (see the file header). */
async function planGuestLines(tx: Tx, items: readonly GuestCartItem[]): Promise<PlannedLine[]> {
  const valid = items.filter((item) => Number.isInteger(item.quantity) && item.quantity > 0 && Number.isInteger(item.productId));
  const productIds = [...new Set(valid.map((item) => item.productId))];
  if (productIds.length === 0) return [];
  const products = await tx.product.findMany({
    where: { id: { in: productIds }, isActive: true },
    select: { id: true, variants: { select: { id: true, stock: true } } },
  });
  const productById = new Map(products.map((product) => [product.id, product]));

  const planned = new Map<string, PlannedLine>();
  for (const item of valid) {
    const product = productById.get(item.productId);
    if (!product) continue;
    const resolved = resolveCartVariant(product, item.variantId);
    if (resolved === null || resolved === "out_of_stock" || resolved.stock <= 0) continue;
    const key = `${item.productId}:${resolved.variantId}`;
    const priceSeen = typeof item.priceSeen === "number" && Number.isFinite(item.priceSeen) && item.priceSeen >= 0 ? item.priceSeen : null;
    const current = planned.get(key);
    planned.set(key, {
      productId: item.productId,
      variantId: resolved.variantId,
      quantity: (current?.quantity ?? 0) + item.quantity,
      limit: Math.min(MAX_CART_QUANTITY, resolved.stock),
      selected: (current?.selected ?? false) || item.selected !== false,
      priceSeen: current?.priceSeen ?? priceSeen,
    });
  }
  return [...planned.values()];
}

async function mergeCartInTx(tx: Tx, userId: number, items: readonly GuestCartItem[]): Promise<void> {
  const cartId = await lockCartId(tx, userId);
  for (const line of await planGuestLines(tx, items)) {
    await mergeCartLine(tx, cartId, line);
  }
}

async function mergeFavoritesInTx(tx: Tx, userId: number, productIds: readonly number[]): Promise<void> {
  const ids = await activeProductIds(tx, productIds);
  if (ids.length > 0) {
    await tx.favorite.createMany({ data: ids.map((productId) => ({ userId, productId })), skipDuplicates: true });
  }
}

/**
 * Merges guest items into the user's cart: quantities of matching
 * (productId, variantId) lines are added together, capped at 99 and at the
 * variant stock; a merged line is selected when either side had it selected.
 * Returns the number of lines in the resulting cart.
 */
export async function syncGuestCartToDb(userId: number, items: GuestCartItem[]): Promise<number> {
  return withRetry(async (tx) => {
    if (!(await lockUser(tx, userId))) return 0;
    await mergeCartInTx(tx, userId, items);
    return (await getDbCart(userId, tx)).length;
  });
}

/** Adds guest favorites to the user's favorites (duplicates, unknown and inactive products are ignored). Returns the total count. */
export async function syncGuestFavoritesToDb(userId: number, productIds: number[]): Promise<number> {
  return withRetry(async (tx) => {
    if (!(await lockUser(tx, userId))) return 0;
    await mergeFavoritesInTx(tx, userId, productIds);
    return (await getFavoriteIds(userId, tx)).length;
  });
}

/**
 * Merges both guest stores atomically (one transaction, user row locked) and
 * returns the resulting server state (cart oldest first, favorites in
 * insertion order). Either everything is merged or nothing is.
 */
export async function mergeGuestDataToDb(
  userId: number,
  guest: { cart: GuestCartItem[]; favorites: number[] },
): Promise<{ cart: DbCartItem[]; favorites: number[] }> {
  return withRetry(async (tx) => {
    if (!(await lockUser(tx, userId))) return { cart: [], favorites: [] };
    await mergeCartInTx(tx, userId, guest.cart);
    await mergeFavoritesInTx(tx, userId, guest.favorites);
    const cart = await getDbCart(userId, tx);
    const favorites = await getFavoriteIds(userId, tx);
    return { cart, favorites };
  });
}
