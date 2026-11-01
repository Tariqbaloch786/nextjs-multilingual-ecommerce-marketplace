/**
 * Signed-in shoppers' cart and favorites in the database (server only).
 * Called from the server actions in src/actions/user-cart.ts and
 * src/actions/user-favorites.ts; every cart mutation returns the full cart so
 * the client store can reconcile.
 *
 * Rules: quantities are capped at MAX_CART_QUANTITY and at the variant's
 * stock; a line is keyed by (productId, variantId). A product that has
 * variants is always stored with a concrete variant: `variantId: null` from
 * the client is normalised to the product's first in-stock variant (no
 * variant in stock → out_of_stock; a product without variants cannot be
 * sold → not_found). That keeps every new line under the
 * @@unique(cartId, productId, variantId) index (MySQL treats NULLs as
 * distinct), so concurrent adds cannot create duplicates. Legacy NULL lines
 * can still be changed or removed. Prices are never stored except
 * `priceSeen`, the last price shown (for change notices only).
 * Favorites only accept, and only return, active products.
 */
import type { Prisma } from "@prisma/client";
import type { LocaleCode } from "@/config/site";
import { getCartLines, type CartLineDto } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";

export const MAX_CART_QUANTITY = 99;

export interface DbCartItem {
  productId: number;
  variantId: number | null;
  quantity: number;
  selected: boolean;
  priceSeen: number | null;
}

export interface CartLineKey {
  productId: number;
  variantId: number | null;
}

/** A selected, available cart line with current DB data (see getCheckoutLines). */
export interface CheckoutLine extends CartLineDto {
  quantity: number;
  priceSeen: number | null;
}

export type CartMutationError = "not_found" | "out_of_stock";

type Db = typeof prisma | Prisma.TransactionClient;

const sameKey = (a: CartLineKey, b: CartLineKey): boolean => a.productId === b.productId && a.variantId === b.variantId;

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Caps a quantity at 99 and at the known stock (stock ≤ 0 keeps the 99 cap; checkout reports it). */
export function capQuantity(quantity: number, stock: number | null): number {
  const limit = stock !== null && stock > 0 ? Math.min(MAX_CART_QUANTITY, stock) : MAX_CART_QUANTITY;
  return Math.max(0, Math.min(Math.floor(quantity), limit));
}

/**
 * The variant a cart line for `product` must hold: the requested one when it
 * belongs to the product, or — for `variantId: null` — the first in-stock
 * variant (lowest id). Returns:
 *   { variantId, stock }  → store the line with this concrete variant;
 *   "out_of_stock"        → null was asked for, but no variant is in stock;
 *   null                  → unknown variant, or a product without variants.
 */
export function resolveCartVariant(
  product: { variants: readonly { id: number; stock: number }[] },
  variantId: number | null,
): { variantId: number; stock: number } | "out_of_stock" | null {
  if (variantId === null) {
    if (product.variants.length === 0) return null;
    const inStock = [...product.variants].sort((a, b) => a.id - b.id).find((variant) => variant.stock > 0);
    return inStock ? { variantId: inStock.id, stock: inStock.stock } : "out_of_stock";
  }
  const variant = product.variants.find((v) => v.id === variantId);
  return variant ? { variantId: variant.id, stock: variant.stock } : null;
}

/** The user's cart id, creating the cart on first use (INSERT IGNORE: safe under concurrent first adds). */
async function ensureCartId(db: Db, userId: number): Promise<number> {
  const found = await db.cart.findUnique({ where: { userId }, select: { id: true } });
  if (found) return found.id;
  await db.cart.createMany({ data: [{ userId }], skipDuplicates: true });
  const cart = await db.cart.findUniqueOrThrow({ where: { userId }, select: { id: true } });
  return cart.id;
}

/**
 * Inside a transaction: the user's cart id (the cart is created when missing,
 * INSERT IGNORE), read with a row lock so it is current even under
 * REPEATABLE READ (a plain read could miss a cart committed after the
 * transaction's snapshot).
 */
export async function lockCartId(tx: Prisma.TransactionClient, userId: number): Promise<number> {
  await tx.cart.createMany({ data: [{ userId }], skipDuplicates: true });
  const rows = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM Cart WHERE userId = ${userId} FOR UPDATE`;
  const id = rows[0]?.id;
  if (id === undefined) throw new Error(`[cart-db] the cart of user ${userId} could not be created`);
  return Number(id);
}

async function findCartId(db: Db, userId: number): Promise<number | null> {
  const cart = await db.cart.findUnique({ where: { userId }, select: { id: true } });
  return cart?.id ?? null;
}

const lineWhere = (cartId: number, key: CartLineKey): Prisma.CartItemWhereInput => ({
  cartId,
  productId: key.productId,
  variantId: key.variantId,
});

/**
 * Stock cap for an EXISTING line (quantity changes): the product must be
 * active and the variant (when given) must belong to it. For a legacy NULL
 * line the first in-stock variant caps it (that is what getCartLines shows).
 * Returns null when the line is invalid.
 */
async function lineStock(db: Db, key: CartLineKey): Promise<{ stock: number | null } | null> {
  const product = await db.product.findFirst({
    where: { id: key.productId, isActive: true },
    select: { id: true, variants: { select: { id: true, stock: true } } },
  });
  if (!product) return null;
  if (key.variantId === null) {
    const fallback = product.variants.find((variant) => variant.stock > 0) ?? product.variants[0];
    return { stock: fallback ? fallback.stock : null };
  }
  const variant = product.variants.find((v) => v.id === key.variantId);
  return variant ? { stock: variant.stock } : null;
}

/**
 * Adds `quantity` units to one cart line inside `db`, safe against concurrent
 * writers: one atomic UPDATE, else INSERT IGNORE, else the UPDATE again (a
 * concurrent insert won). The merged quantity is capped at `limit` (1–99);
 * `selected: true` selects the line (false keeps an existing line's flag);
 * `priceSeen` only fills an empty priceSeen. A NULL variant (legacy lines,
 * products without variants) is matched explicitly, so callers should hold
 * the user's row lock for those.
 */
export async function mergeCartLine(
  db: Db,
  cartId: number,
  line: { productId: number; variantId: number | null; quantity: number; limit: number; selected: boolean; priceSeen: number | null },
): Promise<void> {
  const limit = Math.max(1, Math.min(MAX_CART_QUANTITY, Math.floor(line.limit)));
  const add = Math.max(1, Math.floor(line.quantity));
  const priceSeen = line.priceSeen !== null && line.priceSeen >= 0 ? round2(line.priceSeen) : null;
  const selected = line.selected ? 1 : 0;

  if (line.variantId === null) {
    const existing = await db.cartItem.findFirst({ where: lineWhere(cartId, line), select: { id: true, quantity: true, selected: true, priceSeen: true } });
    if (existing) {
      await db.cartItem.update({
        where: { id: existing.id },
        data: {
          quantity: Math.max(1, Math.min(limit, existing.quantity + add)),
          selected: existing.selected || line.selected,
          ...(existing.priceSeen === null && priceSeen !== null ? { priceSeen } : {}),
        },
      });
    } else {
      await db.cartItem.create({ data: { cartId, productId: line.productId, variantId: null, quantity: Math.min(limit, add), selected: line.selected, priceSeen } });
    }
    return;
  }

  const variantId = line.variantId;
  const update = () => db.$executeRaw`UPDATE CartItem
      SET quantity = GREATEST(1, LEAST(${limit}, quantity + ${add})),
          selected = (selected OR ${selected}),
          priceSeen = COALESCE(priceSeen, ${priceSeen}),
          updatedAt = UTC_TIMESTAMP(3)
      WHERE cartId = ${cartId} AND productId = ${line.productId} AND variantId = ${variantId}`;
  if ((await update()) > 0) return;
  const inserted = await db.cartItem.createMany({
    data: [{ cartId, productId: line.productId, variantId, quantity: Math.min(limit, add), selected: line.selected, priceSeen }],
    skipDuplicates: true,
  });
  if (inserted.count === 0) await update();
}

/** The user's cart lines, oldest first. */
export async function getDbCart(userId: number, db: Db = prisma): Promise<DbCartItem[]> {
  const cart = await db.cart.findUnique({
    where: { userId },
    select: { items: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] } },
  });
  return (cart?.items ?? []).map((item) => ({
    productId: item.productId,
    variantId: item.variantId,
    quantity: item.quantity,
    selected: item.selected,
    priceSeen: item.priceSeen === null ? null : Number(item.priceSeen),
  }));
}

/**
 * Adds `quantity` units of a line (merging with an existing line; the merged
 * line becomes selected). `price` is the price the shopper saw, stored as
 * priceSeen. `variantId: null` for a product with variants is stored as its
 * first in-stock variant (see resolveCartVariant).
 */
export async function addToDbCart(
  userId: number,
  input: CartLineKey & { quantity: number; price?: number | null },
): Promise<{ ok: true; cart: DbCartItem[] } | { ok: false; error: CartMutationError }> {
  const product = await prisma.product.findFirst({
    where: { id: input.productId, isActive: true },
    select: { id: true, variants: { select: { id: true, stock: true } } },
  });
  if (!product) return { ok: false, error: "not_found" };
  const resolved = resolveCartVariant(product, input.variantId);
  if (resolved === null) return { ok: false, error: "not_found" };
  if (resolved === "out_of_stock" || resolved.stock <= 0) return { ok: false, error: "out_of_stock" };

  const key: CartLineKey = { productId: input.productId, variantId: resolved.variantId };
  const priceSeen = input.price != null && input.price >= 0 ? round2(input.price) : null;
  const limit = capQuantity(MAX_CART_QUANTITY, resolved.stock);
  const cartId = await ensureCartId(prisma, userId);
  let existing = await prisma.cartItem.findFirst({ where: lineWhere(cartId, key), select: { id: true } });
  if (!existing) {
    // INSERT IGNORE: a concurrent add of the same new line (double click) cannot fail on the unique index.
    const inserted = await prisma.cartItem.createMany({
      data: [
        {
          cartId,
          productId: key.productId,
          variantId: key.variantId,
          quantity: Math.max(1, Math.min(limit, input.quantity)),
          selected: true,
          priceSeen,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 1) return { ok: true, cart: await getDbCart(userId) };
    existing = await prisma.cartItem.findFirst({ where: lineWhere(cartId, key), select: { id: true } });
  }
  if (existing) {
    // One atomic statement, so concurrent adds never lose an increment.
    await prisma.$executeRaw`UPDATE CartItem
      SET quantity = GREATEST(1, LEAST(${limit}, quantity + ${input.quantity})),
          selected = 1,
          priceSeen = COALESCE(${priceSeen}, priceSeen),
          updatedAt = UTC_TIMESTAMP(3)
      WHERE id = ${existing.id}`;
  }
  return { ok: true, cart: await getDbCart(userId) };
}

/** Sets a line's quantity (capped); 0 or less removes the line. Unknown lines are ignored. */
export async function setDbCartQuantity(userId: number, input: CartLineKey & { quantity: number }): Promise<DbCartItem[]> {
  const cartId = await findCartId(prisma, userId);
  if (cartId === null) return [];
  if (input.quantity <= 0) {
    await prisma.cartItem.deleteMany({ where: lineWhere(cartId, input) });
  } else {
    const check = await lineStock(prisma, input);
    const quantity = Math.max(1, capQuantity(input.quantity, check?.stock ?? null));
    await prisma.cartItem.updateMany({ where: lineWhere(cartId, input), data: { quantity } });
  }
  return getDbCart(userId);
}

/** Removes the given lines. */
export async function removeFromDbCart(userId: number, keys: readonly CartLineKey[]): Promise<DbCartItem[]> {
  const cartId = await findCartId(prisma, userId);
  if (cartId === null) return [];
  if (keys.length > 0) {
    await prisma.cartItem.deleteMany({ where: { OR: keys.map((key) => lineWhere(cartId, key)) } });
  }
  return getDbCart(userId);
}

/** Selects / deselects the given lines, or every line with `"all"`. */
export async function setDbCartSelected(userId: number, keys: readonly CartLineKey[] | "all", selected: boolean): Promise<DbCartItem[]> {
  const cartId = await findCartId(prisma, userId);
  if (cartId === null) return [];
  if (keys === "all") {
    await prisma.cartItem.updateMany({ where: { cartId }, data: { selected } });
  } else if (keys.length > 0) {
    await prisma.cartItem.updateMany({ where: { OR: keys.map((key) => lineWhere(cartId, key)) }, data: { selected } });
  }
  return getDbCart(userId);
}

/** Records the price the shopper has now seen for a line (acknowledges a price change). */
export async function setDbCartPriceSeen(userId: number, input: CartLineKey & { price: number }): Promise<DbCartItem[]> {
  const cartId = await findCartId(prisma, userId);
  if (cartId === null) return [];
  await prisma.cartItem.updateMany({ where: lineWhere(cartId, input), data: { priceSeen: round2(Math.max(0, input.price)) } });
  return getDbCart(userId);
}

/** Empties the user's cart. */
export async function clearDbCart(userId: number): Promise<void> {
  const cartId = await findCartId(prisma, userId);
  if (cartId !== null) await prisma.cartItem.deleteMany({ where: { cartId } });
}

/**
 * Selected lines that still exist, resolved with current names, prices and
 * stock in `locale` (built on getCartLines). Lines whose quantity exceeds the
 * stock are kept as they are; placeOrder reports them as `stock_changed`.
 */
export async function getCheckoutLines(userId: number, locale: LocaleCode): Promise<CheckoutLine[]> {
  const { lines } = await getSelectedCartLines(userId, locale);
  return lines;
}

/**
 * Like getCheckoutLines, but also returns the selected lines that can no
 * longer be bought (product gone or inactive, variant deleted), with their
 * last known name when there is one.
 */
export async function getSelectedCartLines(
  userId: number,
  locale: LocaleCode,
): Promise<{ lines: CheckoutLine[]; unavailable: (CartLineKey & { name: string; quantity: number })[] }> {
  const items = (await getDbCart(userId)).filter((item) => item.selected);
  if (items.length === 0) return { lines: [], unavailable: [] };
  const resolved = await getCartLines(
    locale,
    items.map(({ productId, variantId }) => ({ productId, variantId })),
  );
  const lines: CheckoutLine[] = [];
  const unavailable: (CartLineKey & { name: string; quantity: number })[] = [];
  for (const item of items) {
    const line = resolved.find((candidate) => sameKey(candidate, item));
    if (line && line.available) lines.push({ ...line, quantity: item.quantity, priceSeen: item.priceSeen });
    else unavailable.push({ productId: item.productId, variantId: item.variantId, name: line?.name ?? "", quantity: item.quantity });
  }
  return { lines, unavailable };
}

// ---------------------------------------------------------------------------
// Favorites
// ---------------------------------------------------------------------------

/**
 * Favorite product ids in the order they were added. Products that are no
 * longer sold (inactive) are left out; their rows stay, so they come back if
 * the product is reactivated.
 */
export async function getFavoriteIds(userId: number, db: Db = prisma): Promise<number[]> {
  const rows = await db.favorite.findMany({
    where: { userId, product: { isActive: true } },
    orderBy: [{ createdAt: "asc" }, { productId: "asc" }],
    select: { productId: true },
  });
  return rows.map((row) => row.productId);
}

/** Keeps only ids of ACTIVE products (unknown or hidden products cannot be favorited). */
export async function activeProductIds(db: Db, productIds: readonly number[]): Promise<number[]> {
  const unique = [...new Set(productIds)];
  if (unique.length === 0) return [];
  const rows = await db.product.findMany({ where: { id: { in: unique }, isActive: true }, select: { id: true } });
  const found = new Set(rows.map((row) => row.id));
  return unique.filter((id) => found.has(id));
}

/** Adds products to the favorites (idempotent; unknown and inactive products are ignored). */
export async function addFavorites(userId: number, productIds: readonly number[]): Promise<number[]> {
  const ids = await activeProductIds(prisma, productIds);
  if (ids.length > 0) {
    await prisma.favorite.createMany({ data: ids.map((productId) => ({ userId, productId })), skipDuplicates: true });
  }
  return getFavoriteIds(userId);
}

/** Removes products from the favorites. */
export async function removeFavorites(userId: number, productIds: readonly number[]): Promise<number[]> {
  if (productIds.length > 0) {
    await prisma.favorite.deleteMany({ where: { userId, productId: { in: [...new Set(productIds)] } } });
  }
  return getFavoriteIds(userId);
}

/** Adds the product when it is not a favorite yet (active products only), removes it otherwise. */
export async function toggleFavorite(userId: number, productId: number): Promise<number[]> {
  const removed = await prisma.favorite.deleteMany({ where: { userId, productId } });
  if (removed.count > 0) return getFavoriteIds(userId);
  return addFavorites(userId, [productId]);
}
