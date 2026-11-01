"use server";

/**
 * Cart server actions for signed-in shoppers. Every mutation returns the full
 * DB cart so the client store can reconcile; expected failures come back as
 * `{ ok: false, error }` (never thrown). Types: `DbCartItem` from
 * src/lib/cart-db.ts (import with `import type`).
 */
import { z } from "zod";
import { AuthRequiredError, requireSessionUser, type SessionUser } from "@/lib/auth/session";
import {
  addToDbCart,
  getDbCart,
  MAX_CART_QUANTITY,
  removeFromDbCart,
  setDbCartPriceSeen,
  setDbCartQuantity,
  setDbCartSelected,
  type CartMutationError,
  type DbCartItem,
} from "@/lib/cart-db";
import { mergeGuestDataToDb } from "@/lib/cart-sync";

type AuthError = { ok: false; error: "auth_required" };
type CartResult = { ok: true; cart: DbCartItem[] } | AuthError | { ok: false; error: "invalid_input" | CartMutationError };

const id = z.number().int().positive();
const lineKey = z.object({ productId: id, variantId: id.nullable() });
const price = z.number().finite().nonnegative().max(10_000_000);

/** Runs `fn` for the signed-in user; maps a missing session to `auth_required`. */
async function withUser<T>(fn: (user: SessionUser) => Promise<T>): Promise<T | AuthError> {
  let user: SessionUser;
  try {
    user = await requireSessionUser();
  } catch (error) {
    if (error instanceof AuthRequiredError) return { ok: false, error: "auth_required" };
    throw error;
  }
  return fn(user);
}

/** The signed-in user's cart lines. */
export async function getMyCart(): Promise<{ ok: true; cart: DbCartItem[] } | AuthError> {
  return withUser(async (user) => ({ ok: true as const, cart: await getDbCart(user.id) }));
}

const addSchema = lineKey.extend({
  quantity: z.number().int().min(1).max(MAX_CART_QUANTITY).default(1),
  price: price.nullable().optional(),
});

/** Adds units of a product/variant (merged with an existing line, capped at 99 and stock). */
export async function cartAdd(input: unknown): Promise<CartResult> {
  const parsed = addSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => addToDbCart(user.id, parsed.data));
}

const quantitySchema = lineKey.extend({ quantity: z.number().int().min(0).max(1000) });

/** Sets a line's quantity; 0 removes the line. */
export async function cartSetQuantity(input: unknown): Promise<CartResult> {
  const parsed = quantitySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => ({ ok: true as const, cart: await setDbCartQuantity(user.id, parsed.data) }));
}

const removeSchema = z.object({ items: z.array(lineKey).min(1).max(200) });

/** Removes lines from the cart. */
export async function cartRemove(input: unknown): Promise<CartResult> {
  const parsed = removeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => ({ ok: true as const, cart: await removeFromDbCart(user.id, parsed.data.items) }));
}

const selectedSchema = z.union([
  z.object({ all: z.literal(true), selected: z.boolean() }),
  z.object({ items: z.array(lineKey).min(1).max(200), selected: z.boolean() }),
]);

/** Checks / unchecks lines (`{ items, selected }`) or the whole cart (`{ all: true, selected }`). */
export async function cartSetSelected(input: unknown): Promise<CartResult> {
  const parsed = selectedSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const data = parsed.data;
  return withUser(async (user) => ({
    ok: true as const,
    cart: await setDbCartSelected(user.id, "all" in data ? "all" : data.items, data.selected),
  }));
}

const priceSeenSchema = lineKey.extend({ price });

/** Stores the price the shopper has now seen (acknowledges a price-change notice). */
export async function cartSetPriceSeen(input: unknown): Promise<CartResult> {
  const parsed = priceSeenSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => ({ ok: true as const, cart: await setDbCartPriceSeen(user.id, parsed.data) }));
}

const mergeSchema = z.object({
  cart: z
    .array(
      lineKey.extend({
        quantity: z.number().int().min(1).max(MAX_CART_QUANTITY),
        selected: z.boolean().optional(),
        priceSeen: price.nullable().optional(),
      }),
    )
    .max(200),
  favorites: z.array(id).max(500),
});

/**
 * Merges the guest (localStorage) cart and favorites into the account right
 * after sign-in and returns the resulting server state. The client must
 * replace its local stores with it (merging the same data twice adds the quantities twice).
 * The merge is all-or-nothing: `merge_failed` means nothing was written, so
 * the client may keep its guest data and retry later.
 */
export async function mergeGuestData(
  input: unknown,
): Promise<
  { ok: true; cart: DbCartItem[]; favorites: number[] } | AuthError | { ok: false; error: "invalid_input" | "merge_failed" }
> {
  const parsed = mergeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => {
    try {
      const merged = await mergeGuestDataToDb(user.id, parsed.data);
      return { ok: true as const, cart: merged.cart, favorites: merged.favorites };
    } catch (error) {
      console.error(`[cart] merging the guest data of user ${user.id} failed`, error);
      return { ok: false as const, error: "merge_failed" as const };
    }
  });
}
