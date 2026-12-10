import { hasLocale } from "next-intl";
import { routing } from "@/i18n/routing";
import { staticParams } from "@/lib/build-phase";
import { renderLogoImage } from "@/lib/seo/og-image";

/** The store name (admin Settings) can change: regenerate at most once an hour. */
export const revalidate = 3600;

// Docker image builds defer these prerenders to the first request (src/lib/build-phase.ts).
export function generateStaticParams(): { locale: string }[] {
  return staticParams(() => routing.locales.map((locale) => ({ locale })));
}

type Context = { params: Promise<{ locale: string }> };

/** Square store logo of a locale (Organization JSON-LD `logo`). */
export async function GET(_request: Request, { params }: Context): Promise<Response> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return new Response(null, { status: 404 });
  return renderLogoImage(locale);
}
