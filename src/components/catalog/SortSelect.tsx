"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { useCatalog, useCatalogParams } from "@/components/catalog/catalog-context";
import { PRODUCT_SORTS, type ProductSort } from "@/lib/catalog-sort";

export function SortSelect() {
  const t = useTranslations("sort");
  const { hasQuery } = useCatalog();
  const { params, update } = useCatalogParams();
  const id = useId();
  const options = PRODUCT_SORTS.filter((sort) => sort !== "relevance" || hasQuery);
  const value: ProductSort = params.sort === "relevance" && !hasQuery ? "popular" : params.sort;

  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-sm text-muted-foreground whitespace-nowrap">
        {t("label")}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => update({ sort: event.target.value as ProductSort })}
        className="h-9 max-w-56 rounded-sm border border-border bg-surface px-2 text-sm focus-visible:outline-2 focus-visible:outline-brand-700"
      >
        {options.map((sort) => (
          <option key={sort} value={sort}>
            {t(sort)}
          </option>
        ))}
      </select>
    </div>
  );
}
