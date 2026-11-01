"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCatalog, useCatalogParams } from "@/components/catalog/catalog-context";
import { priceScale, usdToDisplay } from "@/components/catalog/price-scale";
import { useMoney } from "@/components/settings/CurrencyProvider";
import { countActiveFilters } from "@/lib/catalog-params";
import { fromUsd } from "@/lib/money";

interface Chip {
  key: string;
  label: string;
  remove: () => void;
}

/** Row of active filters, each removable, plus "Reset filters" when there are several. */
export function AppliedChips() {
  const t = useTranslations("filters");
  const { facets } = useCatalog();
  const money = useMoney();
  const { params, update, resetFilters } = useCatalogParams();
  const active = countActiveFilters(params);
  if (active === 0) return null;

  const chips: Chip[] = [];
  const labelOf = (id: number) => {
    for (const attribute of facets.attributes) {
      const option = attribute.options.find((item) => item.id === id);
      if (option) return option.label;
    }
    return String(id);
  };
  const label = (value: number) => money.format(Math.round(value), { trimWholeFraction: true });

  if (params.price) {
    // The URL range is USD; show it as the price filter does (display currency, same grid).
    const { currency } = money;
    const scale = facets.price ? priceScale(facets.price, currency) : null;
    const shown = (usd: number | null, fallback: number | undefined) => {
      if (scale) return usd !== null ? usdToDisplay(usd, currency, scale) : (fallback ?? 0);
      return fromUsd(usd ?? 0, currency);
    };
    const min = shown(params.price.min, scale?.min);
    const max = shown(params.price.max, scale?.max);
    chips.push({ key: "price", label: t("priceRange", { min: label(min), max: label(max) }), remove: () => update({ price: null }) });
  }
  if (params.delivery) {
    chips.push({
      key: "delivery",
      label: params.delivery === "1" ? t("deliveryTomorrow") : t("deliveryUpTo3"),
      remove: () => update({ delivery: null }),
    });
  }
  for (const id of params.brand) {
    chips.push({
      key: `brand-${id}`,
      label: facets.brands.find((brand) => brand.id === id)?.label ?? String(id),
      remove: () => update({ brand: params.brand.filter((item) => item !== id) }),
    });
  }
  for (const id of params.color) chips.push({ key: `color-${id}`, label: labelOf(id), remove: () => update({ color: params.color.filter((item) => item !== id) }) });
  for (const id of params.size) chips.push({ key: `size-${id}`, label: labelOf(id), remove: () => update({ size: params.size.filter((item) => item !== id) }) });
  for (const id of params.ram) chips.push({ key: `ram-${id}`, label: labelOf(id), remove: () => update({ ram: params.ram.filter((item) => item !== id) }) });
  if (params.rating) chips.push({ key: "rating", label: t("rating4"), remove: () => update({ rating: null }) });
  if (params.discount) chips.push({ key: "discount", label: t("discountOnly"), remove: () => update({ discount: false }) });
  if (params.stock) chips.push({ key: "stock", label: t("inStockOnly"), remove: () => update({ stock: false }) });

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label={t("applied")}>
      {chips.map((chip) => (
        <span
          key={chip.key}
          className="inline-flex max-w-full items-center gap-1 rounded-full bg-brand-50 ps-3 pe-1 py-1 text-xs font-medium text-brand-800"
        >
          <span className="truncate">{chip.label}</span>
          <button
            type="button"
            onClick={chip.remove}
            aria-label={t("remove", { name: chip.label })}
            className="flex size-5 shrink-0 items-center justify-center rounded-full hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            <X aria-hidden="true" className="size-3.5" />
          </button>
        </span>
      ))}
      {chips.length > 1 && (
        <button
          type="button"
          onClick={resetFilters}
          className="text-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-700"
        >
          {t("reset")}
        </button>
      )}
    </div>
  );
}
