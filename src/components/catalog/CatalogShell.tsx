"use client";

import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { AppliedChips } from "@/components/catalog/AppliedChips";
import { CatalogProvider, useCatalog } from "@/components/catalog/catalog-context";
import { CatalogResults } from "@/components/catalog/CatalogResults";
import { FilterPanel } from "@/components/catalog/FilterPanel";
import { FilterSheet } from "@/components/catalog/FilterSheet";
import { SortSelect } from "@/components/catalog/SortSelect";
import { ProductGridSkeleton } from "@/components/product/ProductCardSkeleton";
import type { LocaleCode } from "@/config/site";
import type { CatalogFacets, CatalogScope, CategoryNode, ProductList } from "@/lib/i18n-db";

type Props = {
  locale: LocaleCode;
  facets: CatalogFacets;
  scope: Pick<CatalogScope, "categoryId" | "brandId" | "sellerId"> & { query?: string };
  initial: ProductList;
  /** Serialised URL state; remounts the results when filters/sort change. */
  resultsKey: string;
  popularCategories?: CategoryNode[];
  /** H1 + count + chips rendered by the server page. */
  header: ReactNode;
  /** Server-rendered extras below the desktop filters (category page: SidebarBanners, which hides itself below lg). */
  sidebar?: ReactNode;
};

function Body({ scope, initial, resultsKey, popularCategories, header, sidebar }: Omit<Props, "locale" | "facets">) {
  const t = useTranslations("filters");
  const format = useFormatter();
  const { isPending } = useCatalog();

  return (
    <div className="md:grid md:grid-cols-[16rem_minmax(0,1fr)] md:gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <aside className="hidden md:block" aria-label={t("title")}>
        <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto pe-2">
          <h2 className="mb-2 text-base font-bold">{t("title")}</h2>
          <FilterPanel />
          {sidebar}
        </div>
      </aside>

      <div className="min-w-0">
        {header}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <FilterSheet total={initial.total} />
            <span className="text-sm text-muted-foreground">{format.number(initial.total)}</span>
          </div>
          <SortSelect />
        </div>
        <div className="mt-3">
          <AppliedChips />
        </div>
        <div className="mt-4" aria-busy={isPending}>
          {isPending ? (
            <ProductGridSkeleton count={12} />
          ) : (
            <CatalogResults key={resultsKey} scope={scope} initial={initial} popularCategories={popularCategories} />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Client wrapper for every listing page: filters, sort, chips, results, pending skeletons.
 * Prices (cards, price filter, chips) show in the locale's display currency via useMoney().
 */
export function CatalogShell({ locale, facets, scope, ...rest }: Props) {
  return (
    <CatalogProvider value={{ locale, facets, hasQuery: Boolean(scope.query) }}>
      <Body scope={scope} {...rest} />
    </CatalogProvider>
  );
}
