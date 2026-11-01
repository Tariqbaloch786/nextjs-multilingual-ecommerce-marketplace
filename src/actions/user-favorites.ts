"use server";

/**
 * Favorites server actions for signed-in shoppers. Each returns the full list
 * of favorite product ids (insertion order) so the client store can reconcile.
 */
import { z } from "zod";
import { AuthRequiredError, requireSessionUser, type SessionUser } from "@/lib/auth/session";
import { addFavorites, getFavoriteIds, removeFavorites, toggleFavorite } from "@/lib/cart-db";

type AuthError = { ok: false; error: "auth_required" };
type FavoritesResult = { ok: true; ids: number[] } | AuthError | { ok: false; error: "invalid_input" };

const productIdSchema = z.object({ productId: z.number().int().positive() });
const productIdsSchema = z.object({ productIds: z.array(z.number().int().positive()).min(1).max(500) });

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

/** The signed-in user's favorite product ids. */
export async function getMyFavorites(): Promise<{ ok: true; ids: number[] } | AuthError> {
  return withUser(async (user) => ({ ok: true as const, ids: await getFavoriteIds(user.id) }));
}

/** Adds the product to the favorites, or removes it when it is already there. */
export async function favoriteToggle(input: unknown): Promise<FavoritesResult> {
  const parsed = productIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => ({ ok: true as const, ids: await toggleFavorite(user.id, parsed.data.productId) }));
}

/** Idempotent add (e.g. "move to favorites" from the cart). */
export async function favoriteAdd(input: unknown): Promise<FavoritesResult> {
  const parsed = productIdSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => ({ ok: true as const, ids: await addFavorites(user.id, [parsed.data.productId]) }));
}

/** Removes several products at once (`{ productIds }`). */
export async function favoriteRemoveMany(input: unknown): Promise<FavoritesResult> {
  const parsed = productIdsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  return withUser(async (user) => ({ ok: true as const, ids: await removeFavorites(user.id, parsed.data.productIds) }));
}
