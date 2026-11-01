"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from "react";
import { useCatalog, useCatalogParams } from "@/components/catalog/catalog-context";
import { priceScale, rangeToUsd, usdToDisplay } from "@/components/catalog/price-scale";
import { useMoney } from "@/components/settings/CurrencyProvider";

/**
 * Dual-thumb slider plus min/max inputs in the locale's display currency; the
 * URL keeps ?price=min-max in USD (price-scale.ts converts both ways). The
 * slider moves in steps of about one US dollar (1 € / 10 R$ / 100 ₽ / 100 ৳).
 */
export function PriceRangeFilter() {
  const t = useTranslations("filters");
  const { facets } = useCatalog();
  const { params, update } = useCatalogParams();
  const money = useMoney();
  const { currency } = money;
  const id = useId();

  const boundsMin = facets.price?.min ?? 0;
  const boundsMax = facets.price?.max ?? 0;
  const scale = useMemo(() => priceScale({ min: boundsMin, max: boundsMax }, currency), [boundsMin, boundsMax, currency]);
  const applied = params.price;
  const appliedMin = applied?.min != null ? usdToDisplay(applied.min, currency, scale) : scale.min;
  const appliedMax = applied?.max != null ? usdToDisplay(applied.max, currency, scale) : scale.max;
  const [min, setMin] = useState(appliedMin);
  const [max, setMax] = useState(appliedMax);

  // Follow the URL when it changes elsewhere (chip removal, reset).
  useEffect(() => {
    setMin(appliedMin);
    setMax(appliedMax);
  }, [appliedMin, appliedMax]);

  if (!facets.price || boundsMax <= boundsMin) return null;

  // Whole display units (grid values always are; a half-typed "49.5" reads as before: rounded).
  const label = (value: number) => money.format(Math.round(value), { trimWholeFraction: true });

  function commit(nextMin = min, nextMax = max) {
    const { display, usd } = rangeToUsd(nextMin, nextMax, currency, scale);
    setMin(display.min);
    setMax(display.max);
    update({ price: usd });
  }

  function onEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    }
  }

  const span = scale.max - scale.min;
  const startPct = span > 0 ? ((min - scale.min) / span) * 100 : 0;
  const endPct = span > 0 ? ((max - scale.min) / span) * 100 : 100;
  // Typed values outside the scale must not stretch the bar past the track.
  const start = Math.min(100, Math.max(0, startPct));
  const end = Math.min(100, Math.max(0, endPct));

  return (
    <fieldset>
      <legend className="mb-2 text-sm font-bold">{t("price")}</legend>
      <div className="flex items-center gap-2">
        <label className="flex min-w-0 flex-1 flex-col text-xs text-muted-foreground">
          <span>{t("priceFrom")}</span>
          <input
            type="number"
            inputMode="numeric"
            min={scale.min}
            max={scale.max}
            step={scale.step}
            value={min}
            onChange={(event) => setMin(Number(event.target.value))}
            onBlur={() => commit()}
            onKeyDown={onEnter}
            className="mt-0.5 w-full rounded-sm border border-border px-2 py-1 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-brand-700"
          />
        </label>
        <span aria-hidden="true" className="pt-4 text-muted-foreground">
          –
        </span>
        <label className="flex min-w-0 flex-1 flex-col text-xs text-muted-foreground">
          <span>{t("priceTo")}</span>
          <input
            type="number"
            inputMode="numeric"
            min={scale.min}
            max={scale.max}
            step={scale.step}
            value={max}
            onChange={(event) => setMax(Number(event.target.value))}
            onBlur={() => commit()}
            onKeyDown={onEnter}
            className="mt-0.5 w-full rounded-sm border border-border px-2 py-1 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-brand-700"
          />
        </label>
      </div>

      <div className="range-dual relative mt-4 h-5">
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-border" aria-hidden="true" />
        <div
          className="absolute top-1/2 h-1 -translate-y-1/2 rounded-full bg-brand-700"
          style={{ insetInlineStart: `${start}%`, insetInlineEnd: `${100 - end}%` }}
          aria-hidden="true"
        />
        <input
          id={`${id}-min`}
          type="range"
          min={scale.min}
          max={scale.max}
          step={scale.step}
          value={min}
          aria-label={`${t("price")}: ${t("priceFrom")}`}
          aria-valuetext={label(min)}
          onChange={(event) => setMin(Math.min(Number(event.target.value), max))}
          onPointerUp={() => commit()}
          onKeyUp={(event) => (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") && commit()}
        />
        <input
          id={`${id}-max`}
          type="range"
          min={scale.min}
          max={scale.max}
          step={scale.step}
          value={max}
          aria-label={`${t("price")}: ${t("priceTo")}`}
          aria-valuetext={label(max)}
          onChange={(event) => setMax(Math.max(Number(event.target.value), min))}
          onPointerUp={() => commit()}
          onKeyUp={(event) => (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") && commit()}
        />
      </div>
      <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">
        {t("priceRange", { min: label(min), max: label(max) })}
      </p>
    </fieldset>
  );
}
