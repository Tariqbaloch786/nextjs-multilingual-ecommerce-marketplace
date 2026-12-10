"use client";

import { Clock, Search, TrendingUp } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { useMoney } from "@/components/settings/CurrencyProvider";
import { useRouter } from "@/i18n/navigation";
import type { SuggestCategory, SuggestProduct } from "@/lib/i18n-db";

const MAX_RECENT = 8;
const DEBOUNCE_MS = 250;

type Suggestion =
  | { id: string; kind: "recent" | "popular"; value: string }
  | { id: string; kind: "product"; value: string; href: string; product: SuggestProduct }
  | { id: string; kind: "category"; value: string; href: string }
  | { id: string; kind: "all"; value: string };

interface SuggestResponse {
  products: SuggestProduct[];
  categories: SuggestCategory[];
}

function recentKey(locale: string) {
  return `recent-searches:${locale}`;
}

function readRecent(locale: string): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(recentKey(locale)) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function writeRecent(locale: string, items: string[]) {
  try {
    localStorage.setItem(recentKey(locale), JSON.stringify(items));
  } catch {
    // Storage unavailable (private mode): the feature degrades silently.
  }
}

/** Wraps every case-insensitive occurrence of `query` in <mark>. */
function highlight(text: string, query: string): ReactNode {
  const needle = query.trim();
  if (!needle) return text;
  const parts: ReactNode[] = [];
  const lower = text.toLocaleLowerCase();
  const lowerNeedle = needle.toLocaleLowerCase();
  let cursor = 0;
  let index = lower.indexOf(lowerNeedle);
  while (index !== -1) {
    if (index > cursor) parts.push(text.slice(cursor, index));
    parts.push(
      <mark key={index} className="bg-transparent font-semibold text-foreground">
        {text.slice(index, index + needle.length)}
      </mark>,
    );
    cursor = index + needle.length;
    index = lower.indexOf(lowerNeedle, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

type Props = {
  /** Popular queries (second-level category names), already localized. */
  popular: string[];
  initialQuery?: string;
};

/**
 * Header search box (combobox): recent searches + popular queries when empty,
 * live suggestions from /api/suggest (250 ms debounce) while typing, arrow-key
 * navigation, Enter to open the active item or run the search, Esc to close.
 * Product suggestions read "<b>Brand</b> / Name" with the query highlighted in both.
 */
export function SearchBar({ popular, initialQuery = "" }: Props) {
  const t = useTranslations("search");
  const locale = useLocale();
  // Suggestion prices come back in USD; show them in the locale's display currency.
  const money = useMoney();
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [recent, setRecent] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState<SuggestResponse | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const rootRef = useRef<HTMLFormElement>(null);
  const listboxId = useId();

  useEffect(() => {
    setRecent(readRecent(locale));
  }, [locale]);

  // Debounced suggestions.
  useEffect(() => {
    const needle = query.trim();
    if (!needle) {
      setRemote(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/suggest?q=${encodeURIComponent(needle)}&locale=${locale}`, { signal: controller.signal });
        if (!response.ok) return;
        const data = (await response.json()) as SuggestResponse;
        setRemote(data);
      } catch {
        // Aborted or network error: keep whatever we had.
      }
    }, DEBOUNCE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, locale]);

  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  const needle = query.trim();
  const suggestions = useMemo<Suggestion[]>(() => {
    if (!needle) {
      return [
        ...recent.map((value) => ({ id: `recent-${value}`, kind: "recent" as const, value })),
        ...popular.filter((value) => !recent.includes(value)).map((value) => ({ id: `popular-${value}`, kind: "popular" as const, value })),
      ];
    }
    const items: Suggestion[] = [];
    for (const product of remote?.products ?? []) {
      items.push({ id: `product-${product.id}`, kind: "product", value: product.name, href: `/p/${product.slug}`, product });
    }
    for (const category of remote?.categories ?? []) {
      items.push({ id: `category-${category.id}`, kind: "category", value: category.name, href: `/c/${category.slug}` });
    }
    items.push({ id: "all", kind: "all", value: needle });
    return items;
  }, [needle, recent, popular, remote]);

  useEffect(() => {
    setActiveIndex(-1);
  }, [suggestions.length, needle]);

  function remember(value: string) {
    const next = [value, ...recent.filter((item) => item !== value)].slice(0, MAX_RECENT);
    setRecent(next);
    writeRecent(locale, next);
  }

  function submit(value: string) {
    const trimmed = value.trim();
    if (!trimmed) return;
    remember(trimmed);
    setOpen(false);
    router.push({ pathname: "/search", query: { q: trimmed } });
  }

  function activate(item: Suggestion) {
    if (item.kind === "product" || item.kind === "category") {
      if (needle) remember(needle);
      setOpen(false);
      router.push(item.href);
    } else {
      submit(item.value);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const active = activeIndex >= 0 ? suggestions[activeIndex] : undefined;
    if (active) activate(active);
    else submit(query);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!open) setOpen(true);
      if (suggestions.length === 0) return;
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((index) => (index + delta + suggestions.length + 1) % (suggestions.length + 1) - 1);
    } else if (event.key === "Escape") {
      setOpen(false);
      setActiveIndex(-1);
    }
  }

  function clearRecent() {
    setRecent([]);
    writeRecent(locale, []);
  }

  const showList = open && suggestions.length > 0;
  const activeId = activeIndex >= 0 ? `${listboxId}-${suggestions[activeIndex]?.id}` : undefined;
  const firstPopularIndex = suggestions.findIndex((item) => item.kind === "popular");
  const firstCategoryIndex = suggestions.findIndex((item) => item.kind === "category");

  const optionClass = (index: number) =>
    `flex w-full items-center gap-3 px-3 py-1.5 text-start text-sm focus-visible:outline-none ${
      index === activeIndex ? "bg-surface-muted" : "hover:bg-surface-muted"
    }`;

  return (
    <form ref={rootRef} role="search" onSubmit={handleSubmit} className="relative min-w-0 flex-1">
      <div className="flex h-10 overflow-hidden rounded-md border-2 border-brand-700 bg-surface focus-within:border-brand-500 md:h-11">
        <input
          type="search"
          name="q"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder={t("placeholder")}
          aria-label={t("placeholder")}
          role="combobox"
          aria-expanded={showList}
          aria-controls={showList ? listboxId : undefined}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          autoComplete="off"
          enterKeyHint="search"
          className="min-w-0 flex-1 bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground"
        />
        <button
          type="submit"
          aria-label={t("submit")}
          className="flex w-12 shrink-0 items-center justify-center bg-brand-700 text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
        >
          <Search aria-hidden="true" className="size-5" />
        </button>
      </div>

      {showList && (
        // Phones: the box shares the header row with the logo, so the list spans the screen below the header instead.
        <div className="absolute inset-x-0 top-full z-40 mt-1 overflow-hidden rounded-md border border-border bg-surface shadow-lg max-md:fixed max-md:inset-x-2 max-md:top-14 max-md:max-h-[calc(100dvh-4rem)] max-md:overflow-y-auto">
          {!needle && recent.length > 0 && (
            <div className="flex items-center justify-between px-3 pt-2 text-xs text-muted-foreground">
              <span>{t("recent")}</span>
              <button
                type="button"
                onClick={clearRecent}
                className="rounded-sm px-1 text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-700"
              >
                {t("clearRecent")}
              </button>
            </div>
          )}
          <ul id={listboxId} role="listbox" aria-label={t("suggestions")} className="py-1">
            {suggestions.map((item, index) => (
              <li key={item.id} role="presentation">
                {index === firstPopularIndex && !needle && (
                  <div className="px-3 pt-2 pb-1 text-xs text-muted-foreground">{t("popular")}</div>
                )}
                {index === 0 && item.kind === "product" && <div className="px-3 pt-1 pb-1 text-xs text-muted-foreground">{t("products")}</div>}
                {index === firstCategoryIndex && <div className="px-3 pt-2 pb-1 text-xs text-muted-foreground">{t("categories")}</div>}
                <button
                  type="button"
                  id={`${listboxId}-${item.id}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => activate(item)}
                  className={optionClass(index)}
                >
                  {item.kind === "recent" && <Clock aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                  {item.kind === "popular" && <TrendingUp aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                  {item.kind === "product" && (
                    <span className="relative size-10 shrink-0 overflow-hidden rounded-sm bg-surface-muted">
                      {item.product.imageUrl && <Image src={item.product.imageUrl} alt="" fill sizes="40px" className="object-cover" />}
                    </span>
                  )}
                  {item.kind === "category" && <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                  {item.kind === "all" ? (
                    <span className="line-clamp-2 min-w-0 flex-1 wrap-break-word text-brand-700">{t("showAll", { query: item.value })}</span>
                  ) : item.kind === "product" ? (
                    // Same "Brand / Name" pattern as ProductCard; names in the DB no longer contain the brand.
                    <span className="line-clamp-2 min-w-0 flex-1 wrap-break-word">
                      {item.product.brandName && <span className="font-semibold">{highlight(item.product.brandName, needle)} / </span>}
                      {highlight(item.value, needle)}
                    </span>
                  ) : (
                    <span className="line-clamp-2 min-w-0 flex-1 wrap-break-word">{highlight(item.value, needle)}</span>
                  )}
                  {item.kind === "product" && (
                    <span className="shrink-0 text-sm font-semibold text-brand-700">
                      {money.formatUsd(item.product.price)}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}
