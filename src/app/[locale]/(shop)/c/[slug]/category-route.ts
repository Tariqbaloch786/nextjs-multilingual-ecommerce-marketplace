import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import type { LocaleCode } from "@/config/site";
import { redirect } from "@/i18n/navigation";
import { getCategoryById, getCategoryBySlug, type CategoryDetails } from "@/lib/i18n-db";

/** `/c/{id}`: banner links and the admin's "View on store" use the numeric category id. */
const CATEGORY_ID = /^\d+$/;

/**
 * The category a `/c/{slug}` URL shows: a numeric slug redirects (307) to the localized
 * slug, an unknown or hidden category is a 404. The result's `slug` differs from the
 * requested one for the English slug of a category that has its own slug in this locale
 * (or another spelling of the slug); see `redirectToCanonicalCategory`.
 *
 * The segment layout calls it first: it renders outside the route's loading.tsx
 * boundary, so the 307 / 404 keep their status codes. The page reuses the memoised result.
 */
export const categoryForRoute = cache(async (locale: LocaleCode, slug: string): Promise<CategoryDetails> => {
  if (CATEGORY_ID.test(slug)) {
    const target = await getCategoryById(locale, Number(slug));
    if (!target) notFound();
    redirect({ href: `/c/${target.slug}`, locale });
  }
  const category = await getCategoryBySlug(locale, slug);
  if (!category) notFound();
  return category;
});

/**
 * Whether this request is the app's own client-side navigation (a fetch: Sec-Fetch-Dest
 * "empty"), not a document request from a browser, crawler or script.
 */
export async function isClientNavigation(): Promise<boolean> {
  return (await headers()).get("sec-fetch-dest") === "empty";
}

/**
 * Redirects (307) to the canonical localized slug, keeping `query` (the filters). The
 * layout cannot read the query string, so it redirects document requests itself (with
 * the filters dropped: such URLs are typed or stale links) and leaves client-side
 * navigations — the language switcher keeps the filters in the URL — to the page,
 * which passes its search params here.
 */
export function redirectToCanonicalCategory(locale: LocaleCode, category: CategoryDetails, query?: Record<string, string | string[] | undefined>): never {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) search.append(key, item);
  }
  const suffix = search.toString();
  return redirect({ href: `/c/${category.slug}${suffix ? `?${suffix}` : ""}`, locale });
}
