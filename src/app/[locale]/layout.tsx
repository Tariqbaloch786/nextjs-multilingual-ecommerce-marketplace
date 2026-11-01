import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { NextIntlClientProvider, hasLocale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { AuthSync } from "@/components/auth/AuthSync";
import { LoginModal } from "@/components/auth/LoginModal";
import { Toaster } from "@/components/layout/Toaster";
import { getLocaleConfig } from "@/config/site";
import { clientMessages } from "@/i18n/client-messages";
import { routing } from "@/i18n/routing";
import { fontClassFor, fontVariables } from "@/lib/fonts";
import { getStoreName } from "@/lib/store-name";
import { StoreHydrator } from "@/stores/StoreHydrator";
import "../globals.css";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string }>;
};

/** Storefront pages under (shop) are ISR; refresh every 5 minutes. */
export const revalidate = 300;

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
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

  return {
    metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
    title: {
      default: storeName,
      template: `%s | ${storeName}`,
    },
    description: t("description"),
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
              <LoginModal />
              <Toaster />
            </NuqsAdapter>
          </AuthProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
