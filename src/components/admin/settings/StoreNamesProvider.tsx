"use client";

import { useLocale } from "next-intl";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useStoreName } from "@/components/settings/StoreNameProvider";
import { LOCALE_CODES, isLocaleCode, type LocaleCode } from "@/config/site";

/**
 * The store name of EVERY locale for admin client components (the admin layout
 * renders it with getStoreNames()): editors that preview storefront text of another
 * language (SEO title previews in the product / category editors) use
 * `useStoreNames()[tabLocale]`; text in the admin's own language uses
 * `useAdminStoreName()` (= the admin locale's name, e.g. "Reply as {storeName}").
 * Outside the provider every locale falls back to useStoreName().
 */
const StoreNamesContext = createContext<Readonly<Record<LocaleCode, string>> | null>(null);

export function StoreNamesProvider({ names, children }: { names: Readonly<Record<LocaleCode, string>>; children: ReactNode }) {
  return <StoreNamesContext.Provider value={names}>{children}</StoreNamesContext.Provider>;
}

/** Locale → store name (admin). */
export function useStoreNames(): Readonly<Record<LocaleCode, string>> {
  const names = useContext(StoreNamesContext);
  const fallback = useStoreName();
  return useMemo(() => names ?? (Object.fromEntries(LOCALE_CODES.map((code) => [code, fallback])) as Record<LocaleCode, string>), [names, fallback]);
}

/** The store name in the admin's current language. */
export function useAdminStoreName(): string {
  const names = useStoreNames();
  const locale = useLocale();
  return isLocaleCode(locale) ? names[locale] : names.en;
}
