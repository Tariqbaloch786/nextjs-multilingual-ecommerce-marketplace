import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { NextIntlClientProvider, hasLocale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { AuthSync } from "@/components/auth/AuthSync";
import { LazyLoginModal } from "@/components/auth/LazyLoginModal";
import { Toaster } from "@/components/layout/Toaster";
import { getLocaleConfig } from "@/config/site";
import { clientMessages } from "@/i18n/client-messages";
import { routing } from "@/i18n/routing";
import { staticParams } from "@/lib/build-phase";
import { fontClassFor, fontVariables } from "@/lib/fonts";
import { defaultOgImage } from "@/lib/seo/metadata";
import { OG_LOCALES, siteUrl } from "@/lib/seo/urls";
import { getStoreName } from "@/lib/store-name";
import { StoreHydrator } from "@/stores/StoreHydrator";
import "../globals.css";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string }>;
};

/** Storefront pages under (shop) are ISR; refresh every 5 minutes. */
export const revalidate = 300;

// Docker image builds defer these prerenders to the first request (src/lib/build-phase.ts).
export function generateStaticParams() {
  return staticParams(() => routing.locales.map((locale) => ({ locale })));
}

export async function generateMetadata({
  params,
}: Omit<Props, "children">): Promise<Metadata> {
  const { locale: requested } = await params;
  const locale = hasLocale(routing.locales, requested)
    ? requested
    : routing.defaultLocale;
  // Store name of the locale (admin Settings; cached under the "settings" tag, so a save refreshes it).
  const [t, storeName] = await Promise.all([getTranslations({ locale, namespace: "meta" }), getStoreName(locale)]);
  const description = t("description");
  // Defaults for pages without their own Open Graph / Twitter data (admin, errors). Storefront
  // pages replace them through src/lib/seo/page-metadata.ts (canonical, hreflang, robots too).
  const image = defaultOgImage(locale, t("ogImageAlt", { storeName, tagline: t("tagline") }));

  return {
    metadataBase: new URL(siteUrl()),
    title: {
      default: storeName,
      template: `%s | ${storeName}`,
    },
    description,
    applicationName: storeName,
    openGraph: { type: "website", siteName: storeName, locale: OG_LOCALES[locale], title: storeName, description, images: [image] },
    twitter: { card: "summary_large_image", title: storeName, description, images: [{ url: image.url, alt: image.alt }] },
  };
}

/**
 * This is the root layout: it renders <html>, <body> and the app-wide providers.
 * Storefront chrome lives in (shop)/layout.tsx, the admin chrome in admin/layout.tsx.
 * `lang` and `dir` come from the locale config so RTL can be enabled later
 * by editing a single row in src/config/site.ts.
 */
export default async function LocaleLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) {
    notFound();
  }

  // Enable static rendering for this request.
  setRequestLocale(locale);

  const { dir } = getLocaleConfig(locale);
  // Everything but `admin` (added by the admin layout) and `email` (server-only).
  const messages = clientMessages(await getMessages());

  return (
    <html
      lang={locale}
      dir={dir}
      data-locale={locale}
      className={fontVariables}
    >
      <body className={`${fontClassFor(locale)} min-h-dvh antialiased`}>
        <NextIntlClientProvider messages={messages}>
          {/* Client-side session only: no auth() here, so the layout and homepage stay static (ISR). */}
          <AuthProvider>
            <NuqsAdapter>
              <StoreHydrator />
              <AuthSync />
              {children}
              <LazyLoginModal />
              <Toaster />
            </NuqsAdapter>
          </AuthProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
