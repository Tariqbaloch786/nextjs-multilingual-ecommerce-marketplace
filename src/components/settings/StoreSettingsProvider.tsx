"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
// The defaults come straight from site.ts (= DEFAULT_STORE_SETTINGS) so this file does not pull Zod into every storefront page.
import { DELIVERY_FEE, FREE_DELIVERY_THRESHOLD } from "@/config/site";
import type { DeliveryPricing } from "@/lib/order-types";

/**
 * Public store settings for storefront client components (cart page, any "free
 * delivery from …" text). `(shop)/layout.tsx` reads `getCurrencyContext(locale)`
 * on the server and renders this provider with plain values IN THE LOCALE'S
 * DISPLAY CURRENCY (Currency override, else the USD setting converted), so the
 * shop layout stays static (ISR; saving the admin Settings revalidates it).
 * Compare them only with amounts in the same currency (useMoney().fromUsd).
 *
 * Only shopper-facing values are passed down (the delivery pricing); admin-only
 * settings such as the low-stock threshold never reach the browser.
 *
 *   const delivery = useStoreSettings();
 *   computeOrderTotals(lines, null, currency, delivery);
 *
 * The checkout page does NOT rely on this context for its money: it recomputes
 * with `summary.delivery`, the values the server used for its totals.
 */
export type PublicStoreSettings = DeliveryPricing;

const FALLBACK: PublicStoreSettings = { deliveryFee: DELIVERY_FEE, freeDeliveryThreshold: FREE_DELIVERY_THRESHOLD };

const StoreSettingsContext = createContext<PublicStoreSettings>(FALLBACK);

export function StoreSettingsProvider({ deliveryFee, freeDeliveryThreshold, children }: PublicStoreSettings & { children: ReactNode }) {
  const value = useMemo<PublicStoreSettings>(() => ({ deliveryFee, freeDeliveryThreshold }), [deliveryFee, freeDeliveryThreshold]);
  return <StoreSettingsContext.Provider value={value}>{children}</StoreSettingsContext.Provider>;
}

/** The store's delivery pricing (defaults outside a provider, e.g. in isolated renders). */
export function useStoreSettings(): PublicStoreSettings {
  return useContext(StoreSettingsContext);
}
