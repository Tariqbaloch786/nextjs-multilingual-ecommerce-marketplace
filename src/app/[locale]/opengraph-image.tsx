import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";
import { staticParams } from "@/lib/build-phase";
import { renderOgImage } from "@/lib/seo/og-image";

/** Same as OG_IMAGE_SIZE in src/lib/seo/metadata.ts (route config must be a literal). */
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
/** The store name (admin Settings) can change: regenerate at most once an hour. */
export const revalidate = 3600;

// One image per locale, generated at build time (ISR afterwards); Docker image builds defer
// them to the first request (src/lib/build-phase.ts).
export function generateStaticParams(): { locale: string }[] {
  return staticParams(() => routing.locales.map((locale) => ({ locale })));
}

type Props = { params: Promise<{ locale: string }> };

/** Default Open Graph / Twitter image of a locale: store name, tagline, site host. */
export default async function OpenGraphImage({ params }: Props) {
  const { locale } = await params;
  return renderOgImage(hasLocale(routing.locales, locale) ? locale : routing.defaultLocale);
}
