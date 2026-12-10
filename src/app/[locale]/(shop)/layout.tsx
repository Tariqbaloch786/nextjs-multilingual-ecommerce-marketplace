import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { LazyCityModal, LazyMiniCartDrawer } from "@/components/layout/LazyShopOverlays";
import { MobileTabBar } from "@/components/layout/MobileTabBar";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { CurrencyProvider } from "@/components/settings/CurrencyProvider";
import { StoreNameProvider } from "@/components/settings/StoreNameProvider";
import { StoreSettingsProvider } from "@/components/settings/StoreSettingsProvider";
import { routing } from "@/i18n/routing";
import { getCurrencyContext } from "@/lib/currency";
import { jsonLdScript } from "@/lib/json-ld";
import { LOGO_SIZE, logoPath } from "@/lib/seo/metadata";
import { siteJsonLd } from "@/lib/seo/structured-data";
import { getStoreName } from "@/lib/store-name";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string }>;
};

/** The header's category tree comes from the DB; refresh it every 5 minutes. */
export const revalidate = 300;

/**
 * Storefront chrome (route group, no URL segment): header with the catalog
 * menu, footer, mobile tab bar, city modal and mini-cart. The admin area
 * (src/app/[locale]/admin) has its own layout and does not render these.
 *
 * Admin Settings reach client components through three providers with plain
 * values (all cached server reads, revalidated by the Settings actions):
 * CurrencyProvider (the locale's display currency → useMoney()),
 * StoreSettingsProvider (delivery fee / free-delivery threshold IN that
 * currency → useStoreSettings()) and StoreNameProvider (→ useStoreName()).
 */
export default async function ShopLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const [{ currency, delivery }, storeName] = await Promise.all([getCurrencyContext(locale), getStoreName(locale)]);
  // Organization + WebSite (with the search action) on every storefront page.
  const siteLd = siteJsonLd({ locale, storeName, logoUrl: logoPath(locale, storeName),logoSize: LOGO_SIZE });

  return (
    <StoreNameProvider storeName={storeName}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(siteLd) }} />
      <CurrencyProvider currency={currency}>
        <StoreSettingsProvider deliveryFee={delivery.deliveryFee} freeDeliveryThreshold={delivery.freeDeliveryThreshold}>
          <div className="flex min-h-dvh flex-col pb-16 md:pb-0">
            <SiteHeader locale={locale} />
            <main className="flex-1">{children}</main>
            <SiteFooter />
            <MobileTabBar />
            <LazyCityModal />
            <LazyMiniCartDrawer />
          </div>
        </StoreSettingsProvider>
      </CurrencyProvider>
    </StoreNameProvider>
  );
}
