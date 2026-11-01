"use client";

import { Clock, MapPin, Search, X } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { useId, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import type { PickupPointDto } from "@/lib/i18n-db";
import { CheckoutNotice, FieldError, inputClass, optionCardClass, radioClass } from "./ui";

export interface FocusHandle {
  focus(): void;
}

/** Case- and accent-insensitive comparison key ("Élysée" matches "elysee"). */
const fold = (value: string, locale: string): string => {
  const stripped = value.normalize("NFD").replace(/\p{M}/gu, "");
  try {
    return stripped.toLocaleLowerCase(locale);
  } catch {
    return stripped.toLowerCase();
  }
};

interface Props {
  points: readonly PickupPointDto[];
  selectedId: number | null;
  onSelect: (id: number) => void;
  /** Translated error under the list (nothing chosen, point no longer available). */
  error: string | null;
  disabled?: boolean;
  ref?: Ref<FocusHandle>;
}

/**
 * Pickup point choice: a search box filtering by name and address, the list
 * as a radio group (translated name, address, opening hours) and a static
 * placeholder map with the selected point's card on top. The map is
 * decorative (aria-hidden): the list carries the same information.
 */
export function PickupPointPicker({ points, selectedId, onSelect, error, disabled = false, ref }: Props) {
  const t = useTranslations("checkout.delivery.pickup");
  const locale = useLocale();
  const baseId = useId();
  const searchId = `${baseId}-search`;
  const countId = `${baseId}-count`;
  const errorId = `${baseId}-error`;
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const radioRefs = useRef(new Map<number, HTMLInputElement>());

  const filtered = useMemo(() => {
    const tokens = fold(query.trim(), locale).split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return points;
    return points.filter((point) => {
      const haystack = fold(`${point.name} ${point.address}`, locale);
      return tokens.every((token) => haystack.includes(token));
    });
  }, [points, query, locale]);

  const selected = points.find((point) => point.id === selectedId) ?? null;

  useImperativeHandle(ref, () => ({
    focus: () => {
      const target =
        (selectedId !== null ? radioRefs.current.get(selectedId) : undefined) ??
        (filtered[0] ? radioRefs.current.get(filtered[0].id) : undefined) ??
        searchRef.current;
      target?.focus();
    },
  }));

  if (points.length === 0) return <CheckoutNotice tone="warning" title={t("none")} />;

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      {/* Decorative map; the selected point is repeated on it for sighted users. */}
      <div aria-hidden="true" className="relative aspect-[16/9] min-w-0 overflow-hidden rounded-md border border-border bg-surface-muted lg:order-2 lg:aspect-auto lg:min-h-72">
        <Image src="/images/map-placeholder.svg" alt="" fill sizes="(min-width: 1024px) 24rem, 100vw" className="object-cover" />
        <div className="absolute inset-x-2 bottom-2 rounded-sm bg-surface/95 p-2 text-xs shadow-sm">
          {selected ? (
            <>
              <p className="font-semibold wrap-break-word text-foreground">{selected.name}</p>
              <p className="wrap-break-word text-muted-foreground">{selected.address}</p>
            </>
          ) : (
            <p className="wrap-break-word text-muted-foreground">{t("mapHint")}</p>
          )}
        </div>
      </div>

      <div className="min-w-0">
        <label htmlFor={searchId} className="mb-1 block text-sm font-medium wrap-break-word">
          {t("searchLabel")}
        </label>
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={searchRef}
            id={searchId}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("searchPlaceholder")}
            aria-describedby={countId}
            autoComplete="off"
            enterKeyHint="search"
            disabled={disabled}
            className={`${inputClass(false)} ps-9 ${query ? "pe-11" : ""} [&::-webkit-search-cancel-button]:hidden`}
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              aria-label={t("clearSearch")}
              className="absolute end-0.5 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700"
            >
              <X aria-hidden="true" className="size-4" />
            </button>
          )}
        </div>
        <p id={countId} aria-live="polite" className="mt-1 text-xs wrap-break-word text-muted-foreground">
          {t("found", { count: filtered.length })}
        </p>

        <fieldset className="mt-2 min-w-0" disabled={disabled}>
          <legend className="sr-only">{t("listLabel")}</legend>
          {filtered.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground wrap-break-word">{t("noMatches", { query: query.trim() })}</p>
          ) : (
            <ul className="space-y-2 lg:max-h-96 lg:overflow-y-auto lg:p-1">
              {filtered.map((point) => (
                <li key={point.id}>
                  <label className={optionCardClass}>
                    <input
                      ref={(node) => {
                        if (node) radioRefs.current.set(point.id, node);
                        else radioRefs.current.delete(point.id);
                      }}
                      type="radio"
                      name={`${baseId}-pickup`}
                      value={point.id}
                      checked={point.id === selectedId}
                      onChange={() => onSelect(point.id)}
                      aria-describedby={error ? errorId : undefined}
                      className={radioClass}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start gap-1.5 text-sm font-semibold wrap-break-word text-foreground">
                        <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-brand-700" />
                        <span className="min-w-0">{point.name}</span>
                      </span>
                      <span className="mt-0.5 block text-sm wrap-break-word text-foreground">{point.address}</span>
                      <span className="mt-1 flex items-start gap-1.5 text-xs text-muted-foreground">
                        <Clock aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                        <span className="min-w-0 wrap-break-word">{t("hours", { hours: point.hours })}</span>
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        {error && <FieldError id={errorId}>{error}</FieldError>}
      </div>
    </div>
  );
}
