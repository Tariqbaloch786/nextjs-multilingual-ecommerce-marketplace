import type { Metadata } from "next";
import type { LocaleCode } from "@/config/site";
import { notFoundMetadata } from "@/lib/seo/page-metadata";

/**
 * Head of a 404 thrown by a segment layout (product, category, brand, seller: they resolve
 * their record before the loading.tsx boundary). Without a generateMetadata on that
 * layout, Next sends only a bare noindex for such a 404; with this one the localized 404
 * metadata (title, noindex + follow, Open Graph) is sent — in <head> on the ISR product
 * route, streamed after it on the dynamic listing routes, like their other metadata.
 */
export function segmentNotFoundMetadata(locale: LocaleCode): Promise<Metadata> {
  return notFoundMetadata(locale, "");
}
