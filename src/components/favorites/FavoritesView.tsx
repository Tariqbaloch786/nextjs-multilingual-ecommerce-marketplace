"use client";

import { LoaderCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { loadProductsByIds } from "@/actions/cart";
import { ProductGrid } from "@/components/product/ProductGrid";
import type { LocaleCode } from "@/config/site";
import { usePersistHydrated } from "@/hooks/usePersistHydrated";
import { Link } from "@/i18n/navigation";
import type { ProductCard as ProductCardDto } from "@/lib/i18n-db";
import { useFavoritesStore } from "@/stores/favorites";

/** Favorited products (ids from localStorage) rendered with the catalog grid. */
export function FavoritesView() {
  const t = useTranslations("favoritesPage");
  const tEmpty = useTranslations("empty.favorites");
  const locale = useLocale() as LocaleCode;
  const ids = useFavoritesStore((state) => state.ids);
  const hydrated = usePersistHydrated(useFavoritesStore);
  const [products, setProducts] = useState<ProductCardDto[] | null>(null);
  const key = ids.join(",");

  useEffect(() => {
    if (!hydrated) return;
    if (!key) {
      setProducts([]);
      return;
    }
    let active = true;
    const requested = key.split(",").map(Number);
    loadProductsByIds({ locale, ids: requested })
      .then((cards) => {
        if (!active) return;
        setProducts(cards);
        const found = new Set(cards.map((card) => card.id));
        const missing = requested.filter((id) => !found.has(id));
        if (missing.length > 0) useFavoritesStore.getState().removeMany(missing);
      })
      .catch(() => active && setProducts([]));
    return () => {
      active = false;
    };
  }, [hydrated, key, locale]);

  if (!hydrated || products === null) {
    return (
      <div className="flex justify-center py-16" aria-busy="true">
        <LoaderCircle aria-hidden="true" className="size-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (products.length === 0) {
    return (
      <div className="mx-auto max-w-md rounded-md border border-border bg-surface p-8 text-center">
        <p className="text-lg font-semibold">{tEmpty("title")}</p>
        <p className="mt-1 text-sm text-muted-foreground">{tEmpty("description")}</p>
        <Link href="/search" className="mt-6 inline-flex rounded-sm bg-brand-700 px-4 py-2 text-sm font-medium text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
          {t("goToCatalog")}
        </Link>
      </div>
    );
  }

  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">{t("count", { count: products.length })}</p>
      <ProductGrid products={products} priorityCount={6} />
    </div>
  );
}
