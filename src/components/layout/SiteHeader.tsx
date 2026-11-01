import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { CatalogMenu } from "@/components/layout/CatalogMenu";
import { CitySelector } from "@/components/layout/CitySelector";
import { HeaderActions } from "@/components/layout/HeaderActions";
import { Logo } from "@/components/layout/Logo";
import { SearchBar } from "@/components/layout/SearchBar";
import type { LocaleCode } from "@/config/site";
import { Link } from "@/i18n/navigation";
import { getCategoryTree } from "@/lib/i18n-db";
import { getStoreName } from "@/lib/store-name";

/**
 * Sticky site header. Desktop: thin grey utility row (city, sell, help,
 * language) + white main row (logo, catalog button, search, actions).
 * Mobile: logo + search only; the rest lives in the bottom tab bar and the
 * catalog drawer.
 */
export async function SiteHeader({ locale }: { locale: LocaleCode }) {
  const [t, tree, storeName] = await Promise.all([getTranslations("header"), getCategoryTree(locale), getStoreName(locale)]);
  const popular = tree.flatMap((root) => root.children.map((child) => child.name)).slice(0, 8);

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-surface shadow-sm">
      <div className="hidden bg-surface-muted md:block">
        <div className="mx-auto flex h-8 max-w-7xl items-center justify-between gap-4 px-4">
          <CitySelector />
          <nav aria-label={t("menu")} className="flex items-center gap-4 text-xs">
            <Link href="/sell" className="whitespace-nowrap hover:text-brand-700">
              {t("sellOn", { storeName })}
            </Link>
            <Link href="/help" className="whitespace-nowrap hover:text-brand-700">
              {t("help")}
            </Link>
            <LanguageSwitcher tone="light" size="sm" />
          </nav>
        </div>
      </div>

      <div className="relative">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 md:h-[4.5rem] md:gap-4">
          <Logo storeName={storeName} />
          <CatalogMenu tree={tree} />
          <SearchBar popular={popular} />
          <HeaderActions />
        </div>
      </div>
    </header>
  );
}
