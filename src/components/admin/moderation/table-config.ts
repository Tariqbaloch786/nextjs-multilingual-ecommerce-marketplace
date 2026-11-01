/**
 * URL contracts of the review and question moderation tables (client-safe; shared by
 * the server pages and the client tables).
 *
 *   /admin/reviews?status=pending&rating=1,2&locale=ru&photos=true&reply=false&product=12&q=…&sort=createdAt.desc
 *   /admin/questions?status=unanswered&locale=de&answered=false&product=12&q=…
 *
 * - status   tab; absent = "pending" (the moderation queue). Kept outside the DataTable
 *            config so "Reset filters" never changes the tab.
 * - product  one product id (links from the product editor / dashboard); shown as a chip.
 * - open     review / question id whose detail drawer opens on load (deep links).
 */
import { LOCALE_CODES } from "@/config/site";
import { defineTableConfig } from "@/lib/admin/table-params";

export const REVIEW_TABS = ["pending", "approved", "hidden", "all"] as const;
export type ReviewTabKey = (typeof REVIEW_TABS)[number];

export const QUESTION_TABS = ["pending", "unanswered", "approved", "hidden", "all"] as const;
export type QuestionTabKey = (typeof QUESTION_TABS)[number];

export const REVIEW_RATINGS = ["5", "4", "3", "2", "1"] as const;

export const REVIEWS_TABLE = defineTableConfig({
  sortable: ["createdAt", "rating", "helpfulCount"],
  defaultSort: { id: "createdAt", desc: true },
  filters: {
    rating: { type: "enum", values: REVIEW_RATINGS, multiple: true },
    locale: { type: "enum", values: LOCALE_CODES },
    photos: { type: "boolean" },
    reply: { type: "boolean" },
    product: { type: "int" },
  },
});

export const QUESTIONS_TABLE = defineTableConfig({
  sortable: ["createdAt"],
  defaultSort: { id: "createdAt", desc: true },
  filters: {
    locale: { type: "enum", values: LOCALE_CODES },
    answered: { type: "boolean" },
    product: { type: "int" },
  },
});

/** First value of a search param. */
export function firstParam(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" && first !== "" ? first : null;
}

/** A tab value from the URL, or `fallback`. */
export function parseTab<T extends string>(value: string | string[] | undefined, tabs: readonly T[], fallback: T): T {
  const raw = firstParam(value);
  return raw !== null && (tabs as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

/** A positive id from the URL (`open`, `edit`), or null. */
export function parseIdParam(value: string | string[] | undefined): number | null {
  const raw = firstParam(value);
  if (raw === null || !/^\d{1,10}$/.test(raw)) return null;
  const id = Number(raw);
  return id > 0 && id <= 2_147_483_647 ? id : null;
}

/** Locale-less `path` with the whole current query (the `next` target of the login redirect). */
export function pathWithSearch(path: string, current: Record<string, string | string[] | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(current)) {
    const list = Array.isArray(value) ? value : value === undefined ? [] : [value];
    for (const item of list) query.append(key, item);
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

/** Only http(s) and same-origin paths may become an href or an image source (review photos are stored URLs). */
export function safeMediaUrl(url: string): string | null {
  if (url.startsWith("/") && !url.startsWith("//") && !url.includes("\\")) return url;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Locale-less href of `path` with the current query, `changes` applied and paging
 * reset (tabs and chips link with it).
 */
export function hrefWithParams(path: string, current: Record<string, string | string[] | undefined>, changes: Record<string, string | null>): string {
  const next = new URLSearchParams();
  for (const [key, value] of Object.entries(current)) {
    if (key === "page" || key === "open" || key === "edit" || key === "new" || key in changes) continue;
    const list = Array.isArray(value) ? value : value === undefined ? [] : [value];
    for (const item of list) next.append(key, item);
  }
  for (const [key, value] of Object.entries(changes)) if (value !== null) next.set(key, value);
  const query = next.toString();
  return query ? `${path}?${query}` : path;
}
