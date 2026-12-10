import { notFound } from "next/navigation";
import { cache } from "react";
import type { LocaleCode } from "@/config/site";
import { requirePageUser } from "@/lib/auth/session";
import { getUserOrder } from "@/lib/orders";

/** Order numbers look like "2026-000001" (src/lib/orders.ts). */
export const ORDER_NUMBER = /^\d{4}-\d{6,}$/;

/**
 * The signed-in user's order for `/account/orders/{number}`: signed out → login
 * redirect, a malformed, unknown or another user's number → 404. The segment layout
 * calls it first (outside the route's loading.tsx boundary, so the 404 / 307 keep their
 * status codes); the page reuses the memoised result.
 */
export const orderForRoute = cache(async (locale: LocaleCode, number: string) => {
  if (!ORDER_NUMBER.test(number)) notFound();
  const user = await requirePageUser(locale, `/account/orders/${number}`);
  const order = await getUserOrder(user.id, number, locale);
  if (!order) notFound();
  return { user, order };
});
