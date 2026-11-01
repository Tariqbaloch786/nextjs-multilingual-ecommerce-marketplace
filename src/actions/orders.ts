"use server";

/** Order server actions for signed-in shoppers. */
import { z } from "zod";
import { AuthRequiredError, requireSessionUser } from "@/lib/auth/session";
import { getDbCart, type DbCartItem } from "@/lib/cart-db";
import { cancelPendingOrderForUser, repeatOrderToCart, type CancelPendingOrderResult } from "@/lib/orders";

const numberSchema = z.object({ number: z.string().trim().regex(/^\d{4}-\d{6,}$/) });

/** The signed-in user's id, or null without a session. */
async function sessionUserId(): Promise<number | null> {
  try {
    return (await requireSessionUser()).id;
  } catch (error) {
    if (error instanceof AuthRequiredError) return null;
    throw error;
  }
}

/**
 * "Buy again" (`{ number }`): adds the order's items that are still sold and
 * in stock to the cart. Returns how many lines were added / skipped and the
 * full cart so the client store can reconcile.
 */
export async function repeatOrder(
  input: unknown,
): Promise<
  | { ok: true; added: number; skipped: number; cart: DbCartItem[] }
  | { ok: false; error: "auth_required" | "invalid_input" | "not_found" }
> {
  const parsed = numberSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const userId = await sessionUserId();
  if (userId === null) return { ok: false, error: "auth_required" };
  const result = await repeatOrderToCart(userId, parsed.data.number);
  if (!result) return { ok: false, error: "not_found" };
  return { ok: true, added: result.added, skipped: result.skipped, cart: await getDbCart(userId) };
}

/**
 * Cancels one of the user's orders that is not paid yet (`{ number }`):
 * status NEW with payment PENDING or FAILED (cash on delivery, or a card
 * payment that was never completed). Stock and the promo use are released.
 * Errors: not_found, not_cancellable (already paid, shipped or cancelled; a
 * card payment that turned out to have succeeded is recorded as paid),
 * provider_unavailable (Stripe could not be reached; try again).
 */
export async function cancelPendingOrder(
  input: unknown,
): Promise<CancelPendingOrderResult | { ok: false; error: "auth_required" | "invalid_input" }> {
  const parsed = numberSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const userId = await sessionUserId();
  if (userId === null) return { ok: false, error: "auth_required" };
  return cancelPendingOrderForUser(userId, parsed.data.number);
}
