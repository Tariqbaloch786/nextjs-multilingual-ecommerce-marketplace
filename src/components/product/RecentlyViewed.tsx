"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { loadProductsByIds } from "@/actions/cart";
import { ProductStrip } from "@/components/product/ProductStrip";
import type { LocaleCode } from "@/config/site";
import type { ProductCard as ProductCardDto } from "@/lib/i18n-db";
import { useRecentStore } from "@/stores/recent";

/** Records the current product and shows the other recently viewed ones (localStorage, max 12). */
export function RecentlyViewed({ currentProductId }: { currentProductId: number }) {
  const t = useTranslations("product");
  const locale = useLocale() as LocaleCode;
  const ids = useRecentStore((state) => state.ids);
  const add = useRecentStore((state) => state.add);
  const [products, setProducts] = useState<ProductCardDto[]>([]);
  const others = ids.filter((id) => id !== currentProductId);
  const key = others.join(",");

  useEffect(() => {
    if (useRecentStore.persist.hasHydrated()) add(currentProductId);
    else {
      const unsubscribe = useRecentStore.persist.onFinishHydration(() => add(currentProductId));
      return unsubscribe;
    }
  }, [currentProductId, add]);

  useEffect(() => {
    if (!key) {
      setProducts([]);
      return;
    }
    let active = true;
    loadProductsByIds({ locale, ids: key.split(",").map(Number) })
      .then((cards) => active && setProducts(cards))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [key, locale]);

  if (products.length === 0) return null;
  return (
    <section aria-labelledby="recently-viewed-title">
      <h2 id="recently-viewed-title" className="mb-3 text-xl font-bold md:text-2xl">
        {t("recentlyViewed")}
      </h2>
      <ProductStrip products={products} label={t("recentlyViewed")} />
    </section>
  );
}
