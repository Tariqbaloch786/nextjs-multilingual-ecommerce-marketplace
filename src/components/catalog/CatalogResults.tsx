"use client";

import { LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { parseAsInteger, useQueryState } from "nuqs";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadProductsPage } from "@/actions/catalog";
import { useCatalog, useCatalogParams } from "@/components/catalog/catalog-context";
import { CATALOG_CARD_SIZES } from "@/components/product/card-sizes";
import { ProductCard } from "@/components/product/ProductCard";
import { ProductCardSkeleton } from "@/components/product/ProductCardSkeleton";
import { Link } from "@/i18n/navigation";
import { resolveSort, toProductFilters } from "@/lib/catalog-params";
import type { CatalogScope, CategoryNode, ProductCard as ProductCardDto, ProductList } from "@/lib/i18n-db";

/** Cards whose image is not lazy-loaded: the first row at phone width, where it is the page's LCP image. */
const EAGER_CARDS = 2;

type Props = {
  scope: Pick<CatalogScope, "categoryId" | "brandId" | "sellerId"> & { query?: string };
  initial: ProductList;
  /** Shown in the empty state of search pages. */
  popularCategories?: CategoryNode[];
};

/**
 * Product grid with infinite scroll ("Show more" as a fallback). The first
 * page comes from the server; later pages are fetched through the
 * `loadProductsPage` server action with the same scope, filters and sort.
 * The URL `page` param is updated shallowly as pages load.
 */
export function CatalogResults({ scope, initial, popularCategories = [] }: Props) {
  const t = useTranslations();
  const { locale } = useCatalog();
  const { params, resetFilters } = useCatalogParams();
  const [, setPageParam] = useQueryState("page", parseAsInteger.withDefault(1).withOptions({ shallow: true, history: "replace", scroll: false }));
  const [items, setItems] = useState<ProductCardDto[]>(initial.items);
  const [page, setPage] = useState(initial.page);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const hasMore = page < initial.pageCount;

  const loadMore = useCallback(async () => {
    if (loading || !hasMore) return;
    setLoading(true);
    setError(false);
    try {
      const next = await loadProductsPage({
        locale,
        page: page + 1,
        pageSize: initial.pageSize,
        sort: resolveSort(params, Boolean(scope.query)),
        categoryId: scope.categoryId,
        brandId: scope.brandId,
        sellerId: scope.sellerId,
        query: scope.query,
        filters: toProductFilters(params),
      });
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...next.items.filter((item) => !seen.has(item.id))];
      });
      setPage(next.page);
      void setPageParam(next.page);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [loading, hasMore, locale, page, initial.pageSize, params, scope, setPageParam]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loadMore, hasMore]);

  if (items.length === 0) {
    const isSearch = Boolean(scope.query);
    return (
      <div className="rounded-md border border-border bg-surface p-8 text-center">
        <p className="text-lg font-semibold">{isSearch ? t("empty.search.title") : t("empty.catalog.title")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{isSearch ? t("empty.search.description") : t("empty.catalog.description")}</p>
        <button
          type="button"
          onClick={resetFilters}
          className="mt-4 rounded-sm bg-brand-700 px-4 py-2 text-sm font-medium text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t("filters.reset")}
        </button>
        {isSearch && popularCategories.length > 0 && (
          <div className="mt-6">
            <p className="text-sm text-muted-foreground">{t("search.noResultsHint")}</p>
            <ul className="mt-2 flex flex-wrap justify-center gap-2">
              {popularCategories.map((category) => (
                <li key={category.id}>
                  <Link
                    href={`/c/${category.slug}`}
                    className="inline-flex rounded-full border border-border bg-surface px-3 py-1 text-sm hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                  >
                    {category.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {items.map((product, index) => (
          <li key={product.id}>
            {/* The first row on phones loads eagerly (React preloads non-lazy images in the HTML head). */}
            <ProductCard product={product} eager={index < EAGER_CARDS} highPriority={index === 0} sizes={CATALOG_CARD_SIZES} />
          </li>
        ))}
        {loading &&
          Array.from({ length: 6 }, (_, index) => (
            <li key={`skeleton-${index}`}>
              <ProductCardSkeleton />
            </li>
          ))}
      </ul>

      <div ref={sentinelRef} aria-hidden="true" className="h-px" />

      <div className="mt-6 flex flex-col items-center gap-2" aria-live="polite">
        {loading && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            {t("home.loadingMore")}
          </p>
        )}
        {error && <p className="text-sm text-danger">{t("home.loadError")}</p>}
        {!loading && hasMore && (
          <button
            type="button"
            onClick={() => void loadMore()}
            className="rounded-sm border border-border bg-surface px-6 py-2 text-sm font-medium hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t("home.loadMore")}
          </button>
        )}
        {!hasMore && items.length > initial.pageSize && <p className="text-sm text-muted-foreground">{t("home.endOfFeed")}</p>}
      </div>
    </div>
  );
}
