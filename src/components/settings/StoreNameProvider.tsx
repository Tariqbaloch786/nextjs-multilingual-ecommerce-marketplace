"use client";

import { createContext, useContext, type ReactNode } from "react";
import { STORE_NAME } from "@/config/site";

/**
 * The store name of the current locale for client components (admin Settings →
 * Store name; fallback STORE_NAME). The shop layout renders it with
 * `getStoreName(locale)`. Pass it as the ICU value: t("x", { storeName: useStoreName() }).
 */
const StoreNameContext = createContext<string>(STORE_NAME);

export function StoreNameProvider({ storeName, children }: { storeName: string; children: ReactNode }) {
  return <StoreNameContext.Provider value={storeName}>{children}</StoreNameContext.Provider>;
}

export function useStoreName(): string {
  return useContext(StoreNameContext);
}
