import { getTranslations } from "next-intl/server";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";

/** Storefront strings the banner preview shows around the banner texts, in the previewed language. */
export interface BannerPreviewLabels {
  /** The strip's call to action (home.strip.cta). */
  stripCta: string;
  /** Heading above the sidebar cards (catalog.sidebar.title). */
  sidebarTitle: string;
}

/**
 * Preview labels of every storefront language (server only). The admin client only has
 * the admin language's messages, but a shopper sees the strip's "Shop now" and the
 * sidebar heading in the banner's language, so the editor previews them that way.
 */
export async function loadBannerPreviewLabels(): Promise<Record<LocaleCode, BannerPreviewLabels>> {
  const entries = await Promise.all(
    LOCALE_CODES.map(async (locale) => {
      const [strip, sidebar] = await Promise.all([
        getTranslations({ locale, namespace: "home.strip" }),
        getTranslations({ locale, namespace: "catalog.sidebar" }),
      ]);
      return [locale, { stripCta: strip("cta"), sidebarTitle: sidebar("title") }] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<LocaleCode, BannerPreviewLabels>;
}
