"use client";

import { Search } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useCatalog, useCatalogParams } from "@/components/catalog/catalog-context";
import { PriceRangeFilter } from "@/components/catalog/PriceRangeFilter";
import type { FacetAttribute, FacetOption } from "@/lib/i18n-db";

const COLLAPSED_COUNT = 6;

function toggleIn(list: number[], id: number): number[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="border-t border-border pt-4">
      <legend className="float-start mb-2 text-sm font-bold">{title}</legend>
      <div className="clear-both">{children}</div>
    </fieldset>
  );
}

function CheckboxOption({
  option,
  checked,
  onToggle,
}: {
  option: FacetOption;
  checked: boolean;
  onToggle: () => void;
}) {
  const format = useFormatter();
  return (
    <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        className="size-4 shrink-0 accent-brand-700 focus-visible:outline-2 focus-visible:outline-brand-700"
      />
      <span className="min-w-0 flex-1 truncate">{option.label}</span>
      <span className="text-xs text-muted-foreground">{format.number(option.count)}</span>
    </label>
  );
}

function ExpandableList({ options, render }: { options: FacetOption[]; render: (option: FacetOption) => React.ReactNode }) {
  const t = useTranslations("filters");
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? options : options.slice(0, COLLAPSED_COUNT);
  return (
    <>
      <ul>
        {visible.map((option) => (
          <li key={option.id}>{render(option)}</li>
        ))}
      </ul>
      {options.length > COLLAPSED_COUNT && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-1 text-sm text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-700"
        >
          {expanded ? t("showFewerOptions") : t("showAllOptions", { count: options.length })}
        </button>
      )}
    </>
  );
}

function BrandFilter() {
  const t = useTranslations("filters");
  const { facets } = useCatalog();
  const { params, update } = useCatalogParams();
  const [query, setQuery] = useState("");
  if (facets.brands.length === 0) return null;
  const normalized = query.trim().toLocaleLowerCase();
  const options = facets.brands.filter((brand) => !normalized || brand.label.toLocaleLowerCase().includes(normalized));

  return (
    <Section title={t("brands")}>
      {facets.brands.length > COLLAPSED_COUNT && (
        <label className="mb-2 flex items-center gap-2 rounded-sm border border-border px-2 py-1 focus-within:border-brand-500">
          <Search aria-hidden="true" className="size-4 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("searchBrands")}
            aria-label={t("searchBrands")}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </label>
      )}
      {options.length === 0 ? (
        <p className="py-1 text-sm text-muted-foreground">{t("noBrands")}</p>
      ) : (
        <ExpandableList
          options={options}
          render={(option) => (
            <CheckboxOption
              option={option}
              checked={params.brand.includes(option.id)}
              onToggle={() => update({ brand: toggleIn(params.brand, option.id) })}
            />
          )}
        />
      )}
    </Section>
  );
}

function ColorFilter({ attribute }: { attribute: FacetAttribute }) {
  const format = useFormatter();
  const { params, update } = useCatalogParams();
  return (
    <Section title={attribute.name}>
      <ul className="flex flex-wrap gap-2">
        {attribute.options.map((option) => {
          const selected = params.color.includes(option.id);
          return (
            <li key={option.id}>
              <button
                type="button"
                onClick={() => update({ color: toggleIn(params.color, option.id) })}
                aria-pressed={selected}
                aria-label={`${option.label} (${format.number(option.count)})`}
                title={option.label}
                className={`flex size-8 items-center justify-center rounded-full border-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                  selected ? "border-brand-700" : "border-border hover:border-brand-300"
                }`}
              >
                <span
                  aria-hidden="true"
                  className="size-5 rounded-full border border-black/10"
                  style={{ backgroundColor: option.colorHex ?? "#ccc" }}
                />
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function AttributeFilter({ attribute, paramKey }: { attribute: FacetAttribute; paramKey: "size" | "ram" }) {
  const { params, update } = useCatalogParams();
  const selected = params[paramKey];
  return (
    <Section title={attribute.name}>
      <ExpandableList
        options={attribute.options}
        render={(option) => (
          <CheckboxOption
            option={option}
            checked={selected.includes(option.id)}
            onToggle={() => update({ [paramKey]: toggleIn(selected, option.id) })}
          />
        )}
      />
    </Section>
  );
}

function DeliveryFilter() {
  const t = useTranslations("filters");
  const format = useFormatter();
  const { facets } = useCatalog();
  const { params, update } = useCatalogParams();
  const name = useId();
  const options = [
    { value: null, label: t("deliveryAny"), count: facets.total },
    { value: "1" as const, label: t("deliveryTomorrow"), count: facets.delivery.tomorrow },
    { value: "3" as const, label: t("deliveryUpTo3"), count: facets.delivery.upTo3 },
  ];
  return (
    <Section title={t("delivery")}>
      <ul>
        {options.map((option) => (
          <li key={option.value ?? "any"}>
            <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
              <input
                type="radio"
                name={name}
                checked={(params.delivery ?? null) === option.value}
                onChange={() => update({ delivery: option.value })}
                className="size-4 accent-brand-700"
              />
              <span className="flex-1">{option.label}</span>
              <span className="text-xs text-muted-foreground">{format.number(option.count)}</span>
            </label>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function ToggleFilters() {
  const t = useTranslations("filters");
  const format = useFormatter();
  const { facets } = useCatalog();
  const { params, update } = useCatalogParams();
  const toggles = [
    { key: "rating", label: t("rating4"), checked: params.rating === "4", count: facets.rating4, set: (on: boolean) => update({ rating: on ? "4" : null }) },
    { key: "discount", label: t("discountOnly"), checked: params.discount, count: facets.discount, set: (on: boolean) => update({ discount: on }) },
    { key: "stock", label: t("inStockOnly"), checked: params.stock, count: facets.inStock, set: (on: boolean) => update({ stock: on }) },
  ];
  return (
    <div className="border-t border-border pt-4">
      <ul>
        {toggles.map((toggle) => (
          <li key={toggle.key}>
            <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
              <input
                type="checkbox"
                checked={toggle.checked}
                onChange={(event) => toggle.set(event.target.checked)}
                className="size-4 accent-brand-700"
              />
              <span className="flex-1">{toggle.label}</span>
              <span className="text-xs text-muted-foreground">{format.number(toggle.count)}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Full filter stack: price, delivery, brands, color, second axis (size/storage), RAM, toggles, reset. */
export function FilterPanel() {
  const t = useTranslations("filters");
  const { facets } = useCatalog();
  const { resetFilters } = useCatalogParams();
  const color = facets.attributes.find((attribute) => attribute.key === "color");
  const secondAxis = facets.attributes.filter((attribute) => attribute.key === "size" || attribute.key === "storage");
  const ram = facets.attributes.find((attribute) => attribute.key === "ram");

  return (
    <div className="space-y-4">
      <PriceRangeFilter />
      <DeliveryFilter />
      <BrandFilter />
      {color && color.options.length > 0 && <ColorFilter attribute={color} />}
      {secondAxis.map((attribute) => (
        <AttributeFilter key={attribute.attributeId} attribute={attribute} paramKey="size" />
      ))}
      {ram && ram.options.length > 0 && <AttributeFilter attribute={ram} paramKey="ram" />}
      <ToggleFilters />
      <div className="border-t border-border pt-4">
        <button
          type="button"
          onClick={resetFilters}
          className="w-full rounded-sm border border-border px-3 py-2 text-sm font-medium hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t("reset")}
        </button>
      </div>
    </div>
  );
}
