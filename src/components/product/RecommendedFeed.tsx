"use client";

import { LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadProductsPage } from "@/actions/catalog";
import { ProductCard } from "@/components/product/ProductCard";
import type { LocaleCode } from "@/config/site";
import type { ProductCard as ProductCardDto, ProductList } from "@/lib/i18n-db";

type Props = {
  locale: LocaleCode;
  initial: ProductList;
};

/**
 * Infinite-scroll feed: the first page is server-rendered, further pages are
 * fetched through the `loadProductsPage` server action when the sentinel
 * becomes visible (or when the "Show more" button is pressed).
 */
export function RecommendedFeed({ locale, initial }: Props) {
  const t = useTranslations("home");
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
      const next = await loadProductsPage({ locale, page: page + 1, pageSize: initial.pageSize, sort: initial.sort });
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...next.items.filter((item) => !seen.has(item.id))];
      });
      setPage(next.page);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [loading, hasMore, locale, page, initial.pageSize, initial.sort]);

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

  return (
    <div>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
        {items.map((product) => (
          <li key={product.id}>
            <ProductCard product={product} />
          </li>
        ))}
      </ul>

      <div ref={sentinelRef} aria-hidden="true" className="h-px" />

      <div className="mt-6 flex flex-col items-center gap-2" aria-live="polite">
        {loading && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
            {t("loadingMore")}
          </p>
        )}
        {error && <p className="text-sm text-danger">{t("loadError")}</p>}
        {!loading && hasMore && (
          <button
            type="button"
            onClick={() => void loadMore()}
            className="rounded-sm border border-border bg-surface px-6 py-2 text-sm font-medium hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t("loadMore")}
          </button>
        )}
        {!hasMore && <p className="text-sm text-muted-foreground">{t("endOfFeed")}</p>}
      </div>
    </div>
  );
}
