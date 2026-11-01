import {
  createLoader,
  createSerializer,
  parseAsArrayOf,
  parseAsBoolean,
  parseAsInteger,
  parseAsString,
  parseAsStringLiteral,
  createParser,
} from "nuqs/server";
import { PRODUCT_SORTS, type ProductSort } from "@/lib/catalog-sort";
import type { ProductFilters } from "@/lib/i18n-db";

/**
 * URL search-param contract shared by the catalog pages (server) and the filter
 * UI (client): ?brand=1,5&price=100-500&color=3,7&size=12&ram=20&delivery=1
 * &rating=4&discount=true&stock=true&sort=price_asc&page=2&q=dress
 * (parsers come from "nuqs/server", which is safe to import on both sides).
 */

export const SORT_VALUES = PRODUCT_SORTS;

/**
 * "100-500", "100-" or "-500", in USD. Up to 2 decimals ("49.73-97.29"): the
 * filter UI converts a display-currency range (e.g. 4 600 ₽) back to USD cents
 * (src/components/catalog/price-scale.ts), so it shows the same range again.
 */
export const parseAsPriceRange = createParser<{ min: number | null; max: number | null }>({
  parse(value) {
    // At most 9 integer digits, so a bound is always a finite number Prisma accepts.
    const match = /^(\d{1,9}(?:\.\d{1,2})?)?-(\d{1,9}(?:\.\d{1,2})?)?$/.exec(value);
    if (!match) return null;
    const min = match[1] ? Number(match[1]) : null;
    const max = match[2] ? Number(match[2]) : null;
    if (min === null && max === null) return null;
    return { min, max };
  },
  serialize(value) {
    return `${value.min ?? ""}-${value.max ?? ""}`;
  },
  eq(a, b) {
    return a.min === b.min && a.max === b.max;
  },
});

export const catalogParsers = {
  q: parseAsString.withDefault(""),
  sort: parseAsStringLiteral(SORT_VALUES).withDefault("popular"),
  page: parseAsInteger.withDefault(1),
  brand: parseAsArrayOf(parseAsInteger).withDefault([]),
  price: parseAsPriceRange,
  color: parseAsArrayOf(parseAsInteger).withDefault([]),
  /** Second variant axis values (size for clothing, storage for electronics). */
  size: parseAsArrayOf(parseAsInteger).withDefault([]),
  ram: parseAsArrayOf(parseAsInteger).withDefault([]),
  delivery: parseAsStringLiteral(["1", "3"] as const),
  rating: parseAsStringLiteral(["4"] as const),
  discount: parseAsBoolean.withDefault(false),
  stock: parseAsBoolean.withDefault(false),
};

export type CatalogParams = Awaited<ReturnType<typeof loadCatalogParams>>;

export const loadCatalogParams = createLoader(catalogParsers);
export const serializeCatalogParams = createSerializer(catalogParsers);

/** Keys that count as "filters" (everything except sort/page/q). */
export const FILTER_KEYS = ["brand", "price", "color", "size", "ram", "delivery", "rating", "discount", "stock"] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];

export function countActiveFilters(params: CatalogParams): number {
  return (
    params.brand.length +
    params.color.length +
    params.size.length +
    params.ram.length +
    (params.price ? 1 : 0) +
    (params.delivery ? 1 : 0) +
    (params.rating ? 1 : 0) +
    (params.discount ? 1 : 0) +
    (params.stock ? 1 : 0)
  );
}

/** URL params → query-layer filters. */
export function toProductFilters(params: CatalogParams): ProductFilters {
  return {
    brandIds: params.brand.length ? params.brand : undefined,
    priceMin: params.price?.min ?? undefined,
    priceMax: params.price?.max ?? undefined,
    attributeValueIds: [...params.color, ...params.size, ...params.ram].length
      ? [...params.color, ...params.size, ...params.ram]
      : undefined,
    maxDeliveryDays: params.delivery ? Number(params.delivery) : undefined,
    minRating: params.rating ? Number(params.rating) : undefined,
    onSale: params.discount || undefined,
    inStock: params.stock || undefined,
  };
}

export function resolveSort(params: CatalogParams, hasQuery: boolean): ProductSort {
  if (params.sort === "relevance" && !hasQuery) return "popular";
  return params.sort;
}

/** Values that reset every filter (keeps q and sort). */
export function clearedFilters(): Partial<CatalogParams> {
  return {
    brand: [],
    price: null,
    color: [],
    size: [],
    ram: [],
    delivery: null,
    rating: null,
    discount: false,
    stock: false,
    page: 1,
  };
}
