import { createLoader, parseAsArrayOf, parseAsString, type SingleParserBuilder } from "nuqs/server";
import { z } from "zod";

/**
 * URL state contract of the admin DataTable (client-safe: imported by server
 * pages AND by the client DataTable, so both sides read the same format).
 *
 *   ?page=2&size=50&sort=createdAt.desc&q=dress&status=NEW,PAID&active=true&created=2026-01-01..2026-01-31
 *
 * - `page`   1-based page, clamped to [1, MAX_PAGE] (and to the last page by `resolvePage`).
 * - `size`   one of PAGE_SIZES (other numbers snap down to the nearest allowed size, minimum 10).
 * - `sort`   "<id>.asc" | "<id>.desc"; ids outside `config.sortable` fall back to `config.defaultSort`.
 * - `q`      trimmed, inner whitespace collapsed, at most MAX_QUERY_LENGTH characters.
 * - filters  one key per entry of `config.filters` (see FilterSpec); invalid values are dropped.
 *
 * Define the config ONCE in a client-safe module next to the table and pass it
 * to `parseTableParams` (server page) and to `<DataTable config>` (client).
 */

/** Allowed page sizes (the page-size select offers exactly these). */
export const PAGE_SIZES = [10, 20, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = 20;
/** Upper bound for `page` so a crafted URL cannot ask the DB for an absurd offset. */
export const MAX_PAGE = 100_000;
export const MAX_QUERY_LENGTH = 100;
/** Keys used by the table itself; filters may not use them. */
export const RESERVED_PARAM_KEYS = ["page", "size", "sort", "q"] as const;

/** Server-side description of one URL filter. */
export type FilterSpec =
  /** One (or with `multiple`, several comma-separated) of `values`. */
  | { readonly type: "enum"; readonly values: readonly string[]; readonly multiple?: boolean }
  /** Positive integer ids (1 … 2^31-1); with `multiple`, comma-separated. */
  | { readonly type: "int"; readonly multiple?: boolean }
  /** "true" | "false"; anything else means "no filter". */
  | { readonly type: "boolean" }
  /** "YYYY-MM-DD..YYYY-MM-DD", either side may be empty ("2026-01-01.." / "..2026-01-31"). */
  | { readonly type: "dateRange" };

export interface TableConfig {
  /** Sort ids the server accepts (column ids or `meta.sortId`s). */
  readonly sortable: readonly string[];
  readonly defaultSort: { readonly id: string; readonly desc: boolean };
  readonly filters?: Readonly<Record<string, FilterSpec>>;
  readonly defaultPageSize?: PageSize;
}

/** Inclusive calendar-day range in "YYYY-MM-DD" (either end may be open). */
export interface DateRange {
  from: string | null;
  to: string | null;
}

/** Parsed value type of one FilterSpec. */
export type FilterValue<S> = S extends { type: "enum"; values: readonly (infer V)[]; multiple: true }
  ? V[]
  : S extends { type: "enum"; values: readonly (infer V)[] }
    ? V | null
    : S extends { type: "int"; multiple: true }
      ? number[]
      : S extends { type: "int" }
        ? number | null
        : S extends { type: "boolean" }
          ? boolean | null
          : S extends { type: "dateRange" }
            ? DateRange | null
            : never;

type FiltersOf<C extends TableConfig> = C["filters"] extends Readonly<Record<string, FilterSpec>> ? C["filters"] : Record<never, FilterSpec>;

export type FilterValues<C extends TableConfig> = { -readonly [K in keyof FiltersOf<C>]: FilterValue<FiltersOf<C>[K]> };

/** Filter ids of a config (for typing `FilterDef` ids). */
export type FilterKey<C extends TableConfig> = Extract<keyof FiltersOf<C>, string>;

export interface SortState<Id extends string = string> {
  id: Id;
  desc: boolean;
}

/** Result of `parseTableParams`: validated, clamped and typed. */
export interface TableParams<C extends TableConfig = TableConfig> {
  page: number;
  pageSize: PageSize;
  sort: SortState<C["sortable"][number]>;
  /** "" when there is no search. */
  q: string;
  filters: FilterValues<C>;
}

/** An option of a select / multi-select filter (labels are translated by the caller). */
export interface FilterOption {
  value: string;
  label: string;
}

/**
 * UI definition of a toolbar filter for `<DataTable filters>` (plain data, so a
 * server page may build it with translated labels and pass it to a client table).
 * - "select" pairs with a single enum/int spec, "multiSelect" with `multiple: true`,
 *   "boolean" with a boolean spec, "dateRange" with a dateRange spec.
 */
export type FilterDef<K extends string = string> =
  | { id: K; type: "select"; label: string; options: readonly FilterOption[] }
  | { id: K; type: "multiSelect"; label: string; options: readonly FilterOption[]; /** Show a search box (default: more than 8 options). */ searchable?: boolean }
  | { id: K; type: "boolean"; label: string; trueLabel?: string; falseLabel?: string }
  | { id: K; type: "dateRange"; label: string };

/**
 * Declares a table config with literal types preserved (so `TableParams` knows
 * the sort ids and filter value types). Throws on reserved filter keys or a
 * default sort that is not sortable — a programming error caught on first use.
 */
export function defineTableConfig<const C extends TableConfig>(config: C): C {
  for (const key of Object.keys(config.filters ?? {})) {
    if ((RESERVED_PARAM_KEYS as readonly string[]).includes(key)) throw new Error(`table filter key "${key}" is reserved`);
    if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)) throw new Error(`table filter key "${key}" must be alphanumeric`);
  }
  if (!config.sortable.includes(config.defaultSort.id)) throw new Error(`default sort "${config.defaultSort.id}" is not sortable`);
  return config;
}

/* ------------------------------------------------------------------ */
/* Primitive codecs (shared by the server parser and the client UI)    */
/* ------------------------------------------------------------------ */

const SORT_PATTERN = /^([A-Za-z0-9_]{1,64})\.(asc|desc)$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const INT_MAX = 2_147_483_647;

/** "createdAt.desc" for `{ id: "createdAt", desc: true }`. */
export function formatSort(sort: SortState): string {
  return `${sort.id}.${sort.desc ? "desc" : "asc"}`;
}

/** Parses "<id>.<dir>" and falls back to the default when the id is not sortable or the value is malformed. */
export function parseSort<C extends TableConfig>(value: string | null | undefined, config: C): SortState<C["sortable"][number]> {
  const match = typeof value === "string" ? SORT_PATTERN.exec(value) : null;
  if (match && config.sortable.includes(match[1])) return { id: match[1], desc: match[2] === "desc" };
  return { id: config.defaultSort.id, desc: config.defaultSort.desc };
}

/** Any number → an allowed page size (snaps down; minimum 10); NaN → `fallback`. */
export function clampPageSize(value: number | string | null | undefined, fallback: PageSize = DEFAULT_PAGE_SIZE): PageSize {
  const n = typeof value === "string" ? Number.parseInt(value, 10) : value;
  if (n === null || n === undefined || !Number.isFinite(n)) return fallback;
  let result: PageSize = PAGE_SIZES[0];
  for (const size of PAGE_SIZES) if (size <= n) result = size;
  return result;
}

/** Any number → a page in [1, MAX_PAGE]; NaN → 1. */
export function clampPage(value: number | string | null | undefined): number {
  const n = typeof value === "string" ? Number.parseInt(value, 10) : value;
  if (n === null || n === undefined || !Number.isFinite(n)) return 1;
  return Math.min(Math.max(1, Math.trunc(n)), MAX_PAGE);
}

/** Trims, collapses inner whitespace, removes control characters and caps the length. */
export function normalizeQuery(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_QUERY_LENGTH)
    .trim();
}

function isCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** "2026-01-01..2026-01-31" → range; swaps reversed ends; invalid → null. */
export function parseDateRange(value: string | null | undefined): DateRange | null {
  if (typeof value !== "string") return null;
  const parts = value.split("..");
  if (parts.length !== 2) return null;
  const from = parts[0] === "" ? null : parts[0];
  const to = parts[1] === "" ? null : parts[1];
  if ((from !== null && !isCalendarDate(from)) || (to !== null && !isCalendarDate(to))) return null;
  if (from === null && to === null) return null;
  if (from !== null && to !== null && from > to) return { from: to, to: from };
  return { from, to };
}

/** Range → "from..to" (empty string when both ends are open). */
export function formatDateRange(range: DateRange | null): string {
  if (!range || (range.from === null && range.to === null)) return "";
  return `${range.from ?? ""}..${range.to ?? ""}`;
}

/**
 * Inclusive day range (UTC days, the app time zone) → Prisma-ready bounds:
 * `{ gte: from 00:00Z, lt: (to + 1 day) 00:00Z }`; open ends are omitted.
 */
export function dateRangeBounds(range: DateRange | null): { gte?: Date; lt?: Date } {
  if (!range) return {};
  const bounds: { gte?: Date; lt?: Date } = {};
  if (range.from) bounds.gte = new Date(`${range.from}T00:00:00Z`);
  if (range.to) {
    const end = new Date(`${range.to}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    bounds.lt = end;
  }
  return bounds;
}

/* ------------------------------------------------------------------ */
/* nuqs parsers                                                        */
/* ------------------------------------------------------------------ */

type StringParser = SingleParserBuilder<string>;
type StringParserWithDefault = ReturnType<StringParser["withDefault"]>;
type ListParserWithDefault = ReturnType<SingleParserBuilder<string[]>["withDefault"]>;
/** Raw (string-valued) parser map; values are validated by `parseTableParams` on the server. */
export type TableParserMap = Record<string, StringParser | StringParserWithDefault | ListParserWithDefault>;

/** Whether a filter spec stores a comma-separated list. */
export function isMultiFilter(spec: FilterSpec): boolean {
  return (spec.type === "enum" || spec.type === "int") && spec.multiple === true;
}

/**
 * Raw nuqs parsers for a config: page/size/sort/q with defaults (so the URL
 * stays clean via clearOnDefault) plus one string or list parser per filter.
 * The client DataTable writes through these; the server reads through them in
 * `parseTableParams`, which then validates every value.
 */
export function tableParsers(config: TableConfig): TableParserMap {
  const parsers: TableParserMap = {
    page: parseAsString.withDefault("1"),
    size: parseAsString.withDefault(String(config.defaultPageSize ?? DEFAULT_PAGE_SIZE)),
    sort: parseAsString.withDefault(formatSort(config.defaultSort)),
    q: parseAsString.withDefault(""),
  };
  for (const [key, spec] of Object.entries(config.filters ?? {})) {
    parsers[key] = isMultiFilter(spec) ? parseAsArrayOf(parseAsString).withDefault([]) : parseAsString;
  }
  return parsers;
}

/* ------------------------------------------------------------------ */
/* Server parsing                                                      */
/* ------------------------------------------------------------------ */

const intSchema = z.coerce.number().int().min(1).max(INT_MAX);

function parseFilter(spec: FilterSpec, raw: string | string[] | null | undefined): unknown {
  switch (spec.type) {
    case "enum": {
      const allowed = new Set(spec.values);
      if (spec.multiple) {
        const list = Array.isArray(raw) ? raw : typeof raw === "string" && raw !== "" ? [raw] : [];
        return [...new Set(list.filter((value) => allowed.has(value)))];
      }
      const value = Array.isArray(raw) ? raw[0] : raw;
      return typeof value === "string" && allowed.has(value) ? value : null;
    }
    case "int": {
      if (spec.multiple) {
        const list = Array.isArray(raw) ? raw : typeof raw === "string" && raw !== "" ? [raw] : [];
        const ids: number[] = [];
        for (const value of list) {
          const parsed = /^\d{1,10}$/.test(value) ? intSchema.safeParse(value) : null;
          if (parsed?.success && !ids.includes(parsed.data)) ids.push(parsed.data);
        }
        return ids;
      }
      const value = Array.isArray(raw) ? raw[0] : raw;
      if (typeof value !== "string" || !/^\d{1,10}$/.test(value)) return null;
      const parsed = intSchema.safeParse(value);
      return parsed.success ? parsed.data : null;
    }
    case "boolean": {
      const value = Array.isArray(raw) ? raw[0] : raw;
      return value === "true" ? true : value === "false" ? false : null;
    }
    case "dateRange": {
      const value = Array.isArray(raw) ? raw[0] : raw;
      return parseDateRange(value);
    }
  }
}

/** What Next passes as `searchParams` (awaited), a URLSearchParams, or a query string. */
export type SearchParamsInput = Record<string, string | string[] | undefined> | URLSearchParams | string;

/**
 * Parses a listing URL on the server (after `await searchParams`):
 *
 * ```ts
 * const params = parseTableParams(await searchParams, PRODUCTS_TABLE);
 * // params.sort.id is typed as the config's sortable ids, params.filters.status as the enum, ...
 * ```
 * Never throws; every invalid value falls back to its default.
 */
export function parseTableParams<C extends TableConfig>(searchParams: SearchParamsInput, config: C): TableParams<C> {
  const raw = createLoader(tableParsers(config))(searchParams);
  const filters: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(config.filters ?? {})) {
    filters[key] = parseFilter(spec, raw[key] as string | string[] | null | undefined);
  }
  return {
    page: clampPage(raw.page as string),
    pageSize: clampPageSize(raw.size as string, config.defaultPageSize ?? DEFAULT_PAGE_SIZE),
    sort: parseSort(raw.sort as string, config),
    q: normalizeQuery(raw.q as string),
    filters: filters as FilterValues<C>,
  };
}

/** Number of pages for `total` rows (at least 1, so "page 1 of 1" shows for empty tables). */
export function pageCountOf(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, pageSize)));
}

/**
 * Clamps the requested page to the last existing page once the total is known
 * and returns Prisma `skip`/`take`:
 *
 * ```ts
 * const total = await prisma.product.count({ where });
 * const { page, skip, take, pageCount } = resolvePage(params, total);
 * const rows = await prisma.product.findMany({ where, orderBy, skip, take });
 * ```
 */
export function resolvePage(params: Pick<TableParams, "page" | "pageSize">, total: number): { page: number; pageCount: number; skip: number; take: number } {
  const pageCount = pageCountOf(total, params.pageSize);
  const page = Math.min(Math.max(1, params.page), pageCount);
  return { page, pageCount, skip: (page - 1) * params.pageSize, take: params.pageSize };
}

/** Prisma-style `orderBy` for simple scalar sorts: `{ [sort.id]: "asc" | "desc" }`. */
export function toOrderBy<Id extends string>(sort: SortState<Id>): Record<Id, "asc" | "desc"> {
  return { [sort.id]: sort.desc ? "desc" : "asc" } as Record<Id, "asc" | "desc">;
}

/** Whether any filter (or the search) differs from its default — drives the "Reset" button. */
export function hasActiveFilters(params: Pick<TableParams, "q" | "filters">): boolean {
  if (params.q !== "") return true;
  return Object.values(params.filters as Record<string, unknown>).some((value) => (Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined));
}
