import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CatalogShell } from "@/components/catalog/CatalogShell";
import { routing } from "@/i18n/routing";
import { loadCatalogParams, resolveSort, serializeCatalogParams, toProductFilters } from "@/lib/catalog-params";
import type { ProductSort } from "@/lib/catalog-sort";
import { getCatalogFacets, getCategoryTree, listProducts, searchProductIds } from "@/lib/i18n-db";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const dynamic = "force-dynamic";

const PAGE_SIZE = 24;

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const { q } = await loadCatalogParams(searchParams);
  const t = await getTranslations({ locale });
  return {
    title: q.trim() ? t("search.resultsFor", { query: q.trim() }) : t("nav.catalog"),
    robots: { index: false, follow: true },
  };
}

/**
 * Search results (?q=) or a sorted catalog listing (?sort= without q), with
 * the same filters, sort and grid as category pages. Results default to
 * relevance order when a query is present.
 */
export default async function SearchPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const raw = await searchParams;
  const catalogParams = await loadCatalogParams(raw);
  const q = catalogParams.q.trim();
  const sort: ProductSort = q && raw.sort === undefined ? "relevance" : resolveSort(catalogParams, Boolean(q));
  const ids = q ? await searchProductIds(locale, q) : undefined;
  const filters = toProductFilters(catalogParams);

  const [facets, list, tree, t] = await Promise.all([
    getCatalogFacets(locale, { ids }),
    listProducts(locale, { ids, filters, sort, page: catalogParams.page, pageSize: PAGE_SIZE }),
    getCategoryTree(locale),
    getTranslations(),
  ]);
  const popularCategories = tree.flatMap((root) => root.children).slice(0, 8);

  return (
    <div className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <CatalogShell
        locale={locale}
        facets={facets}
        scope={{ query: q || undefined }}
        initial={{ ...list, sort }}
        resultsKey={serializeCatalogParams({ ...catalogParams, page: 1 })}
        popularCategories={popularCategories}
        header={
          <>
            <h1 className="text-2xl font-bold tracking-tight md:text-3xl">{q ? t("search.resultsFor", { query: q }) : t("nav.catalog")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t("search.resultsCount", { count: list.total })}</p>
          </>
        }
      />
    </div>
  );
}
