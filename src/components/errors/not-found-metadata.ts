import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { DEFAULT_LOCALE, type LocaleCode } from "@/config/site";
import { routing } from "@/i18n/routing";
import { notFoundMetadata as seoNotFoundMetadata } from "@/lib/seo/page-metadata";

/** The `params` Next.js passes to a not-found file's generateMetadata (those of its segment). */
export type NotFoundMetadataProps = { params?: Promise<{ locale?: string }> };

/**
 * Metadata of the localized 404 pages: translated title and description,
 * `noindex, follow`, Open Graph / Twitter defaults, canonical and hreflang.
 * The 404 is rendered without knowing the requested URL (reading it would need
 * request headers and make cached pages dynamic), so canonical and hreflang
 * point to the home page of each locale — the page the 404 links to — with
 * x-default → the default locale.
 */
export async function notFoundMetadata({ params }: NotFoundMetadataProps): Promise<Metadata> {
  const requested = (await params)?.locale;
  const locale: LocaleCode = requested && hasLocale(routing.locales, requested) ? requested : DEFAULT_LOCALE;
  return seoNotFoundMetadata(locale, "");
}
