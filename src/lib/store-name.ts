/**
 * Store name per locale (server only). Admin Settings edits it with translation
 * tabs (StoreProfile + StoreProfileTranslation, translatable entity "store").
 *
 *   getStoreName(locale)   cached: the locale's row, else the English row, else STORE_NAME
 *   getStoreNames()        every locale at once
 *   loadStoreNames()       uncached (scripts, emails rendered outside a request, tests)
 *
 * Cached under the "settings" tag, so a Settings save (revalidateTag("settings"))
 * refreshes it. Pass the result as the ICU value `storeName`; never type the
 * name. Client components read it with useStoreName() (StoreNameProvider in the
 * shop layout).
 */
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { LOCALE_CODES, STORE_NAME, type LocaleCode } from "@/config/site";
import { fromDbLocale } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import { CACHE_BACKSTOP_SECONDS, SETTINGS_CACHE_TAG } from "@/lib/validation/settings";

function isOutsideNextRuntime(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.startsWith("Invariant: incrementalCache missing") || error.message.startsWith("Invariant: static generation store missing"))
  );
}

/** The store name of every locale (no cache). */
export async function loadStoreNames(): Promise<Record<LocaleCode, string>> {
  const profile = await prisma.storeProfile.findFirst({
    orderBy: { id: "asc" },
    select: { translations: { select: { locale: true, storeName: true } } },
  });
  const byLocale = new Map<LocaleCode, string>();
  for (const row of profile?.translations ?? []) {
    const name = row.storeName.trim();
    if (name) byLocale.set(fromDbLocale(row.locale), name);
  }
  const english = byLocale.get("en") ?? STORE_NAME;
  return Object.fromEntries(LOCALE_CODES.map((code) => [code, byLocale.get(code) ?? english])) as Record<LocaleCode, string>;
}

const loadCached = unstable_cache(loadStoreNames, ["store-names", "v1"], { revalidate: CACHE_BACKSTOP_SECONDS, tags: [SETTINGS_CACHE_TAG] });

export const getStoreNames = cache(async (): Promise<Record<LocaleCode, string>> => {
  try {
    return await loadCached();
  } catch (error) {
    if (isOutsideNextRuntime(error)) return loadStoreNames();
    throw error;
  }
});

export async function getStoreName(locale: LocaleCode): Promise<string> {
  return (await getStoreNames())[locale];
}
