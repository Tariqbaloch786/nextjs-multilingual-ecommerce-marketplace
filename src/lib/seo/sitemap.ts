/**
 * XML sitemaps (pure; the data comes from sitemap-data.ts).
 *
 *   /sitemap.xml                index: every file of every locale
 *   /sitemaps/{locale}.xml      the locale's URLs (home, categories root → leaf, brands,
 *   /sitemaps/{locale}-2.xml …  sellers, products), SITEMAP_PAGE_SIZE per file
 *
 * Each <url> carries the locale's own URL, <lastmod> and xhtml:link alternates for every
 * locale that has the page plus x-default (the English page). Slugs per locale follow the
 * storefront rules (getProductSlugs / getCategorySlugs in src/lib/i18n-db.ts): the locale's
 * own row, else the English slug unless another entity owns it in that locale (then the
 * locale has no URL for it).
 */
import { DEFAULT_LOCALE, LOCALE_CODES, isLocaleCode, type LocaleCode } from "@/config/site";
import { absoluteUrl, hreflangLinks, localizedUrl, samePathInEveryLocale, siteUrl, slugPaths, type HreflangLink, type LocalizedPaths } from "@/lib/seo/urls";

/** At most this many <url> entries per file (the protocol allows 50,000). */
export const SITEMAP_PAGE_SIZE = 5000;

/** Catalog data the sitemaps are built from. Dates are ISO strings (the snapshot is cached as JSON). */
export interface SitemapSnapshot {
  /** Latest change on the home page (newest product / category change), or null. */
  homeLastModified: string | null;
  /** Visible categories, roots first, then second level, then leaves (each level in tree order). */
  categories: { id: number; slugs: Partial<Record<LocaleCode, string>>; lastModified: string | null }[];
  brands: { slug: string; locales: LocaleCode[]; lastModified: string | null }[];
  sellers: { id: number; locales: LocaleCode[]; lastModified: string | null }[];
  products: { id: number; slugs: Partial<Record<LocaleCode, string>>; lastModified: string | null }[];
}

export interface SitemapUrl {
  loc: string;
  lastmod?: string;
  alternates: HreflangLink[];
}

function urlFor(locale: LocaleCode, paths: LocalizedPaths, lastModified: string | null, origin: string): SitemapUrl | null {
  const path = paths[locale];
  if (path === undefined) return null;
  return {
    loc: localizedUrl(locale, path, origin),
    ...(lastModified ? { lastmod: lastModified } : {}),
    alternates: hreflangLinks(paths, { origin }),
  };
}

function pathsForLocales(path: string, locales: readonly LocaleCode[]): LocalizedPaths {
  const every = samePathInEveryLocale(path);
  return Object.fromEntries(locales.map((code) => [code, every[code]])) as LocalizedPaths;
}

/** Every URL of `locale`, in a stable order: home, categories, brands, sellers, products. */
export function sitemapUrlsFor(snapshot: SitemapSnapshot, locale: LocaleCode, origin: string = siteUrl()): SitemapUrl[] {
  const urls: (SitemapUrl | null)[] = [
    urlFor(locale, samePathInEveryLocale(""), snapshot.homeLastModified, origin),
    ...snapshot.categories.map((category) => urlFor(locale, slugPaths("/c", category.slugs), category.lastModified, origin)),
    ...snapshot.brands.map((brand) => urlFor(locale, pathsForLocales(`/brand/${encodeURIComponent(brand.slug)}`, brand.locales), brand.lastModified, origin)),
    ...snapshot.sellers.map((seller) => urlFor(locale, pathsForLocales(`/seller/${seller.id}`, seller.locales), seller.lastModified, origin)),
    ...snapshot.products.map((product) => urlFor(locale, slugPaths("/p", product.slugs), product.lastModified, origin)),
  ];
  return urls.filter((url): url is SitemapUrl => url !== null);
}

/** "en.xml" for page 1, "en-2.xml" for page 2, … */
export function sitemapFileName(locale: LocaleCode, page: number): string {
  return page <= 1 ? `${locale}.xml` : `${locale}-${page}.xml`;
}

/** Inverse of sitemapFileName; null for anything else (unknown locale, "en-1.xml", "en-01.xml", …). */
export function parseSitemapFileName(file: string): { locale: LocaleCode; page: number } | null {
  const match = /^(.+?)(?:-([1-9]\d{0,5}))?\.xml$/.exec(file);
  if (!match || !isLocaleCode(match[1])) return null;
  const page = match[2] ? Number(match[2]) : 1;
  if (match[2] && page < 2) return null;
  return { locale: match[1], page };
}

export function pageCount(urlCount: number, pageSize: number = SITEMAP_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(urlCount / pageSize));
}

/** One page of a locale's URLs; null when the page does not exist. */
export function sitemapPage(urls: readonly SitemapUrl[], page: number, pageSize: number = SITEMAP_PAGE_SIZE): SitemapUrl[] | null {
  if (!Number.isInteger(page) || page < 1 || page > pageCount(urls.length, pageSize)) return null;
  return urls.slice((page - 1) * pageSize, page * pageSize);
}

function latest(values: readonly (string | undefined)[]): string | undefined {
  let best: string | undefined;
  for (const value of values) if (value && (!best || value > best)) best = value;
  return best;
}

export interface SitemapFile {
  locale: LocaleCode;
  page: number;
  file: string;
  loc: string;
  lastmod?: string;
}

/** Every sitemap file of every locale (for the index). */
export function sitemapFiles(snapshot: SitemapSnapshot, origin: string = siteUrl(), pageSize: number = SITEMAP_PAGE_SIZE): SitemapFile[] {
  return LOCALE_CODES.flatMap((locale) => {
    const urls = sitemapUrlsFor(snapshot, locale, origin);
    return Array.from({ length: pageCount(urls.length, pageSize) }, (_, index) => {
      const page = index + 1;
      const file = sitemapFileName(locale, page);
      const lastmod = latest((sitemapPage(urls, page, pageSize) ?? []).map((url) => url.lastmod));
      return { locale, page, file, loc: absoluteUrl(`/sitemaps/${file}`, origin), ...(lastmod ? { lastmod } : {}) };
    });
  });
}

const XML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };

export function xmlEscape(value: string): string {
  return value.replace(/[&<>"']/g, (char) => XML_ESCAPES[char]);
}

const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>';

export function renderUrlset(urls: readonly SitemapUrl[]): string {
  const body = urls.map((url) => {
    const lines = [`<url>`, `<loc>${xmlEscape(url.loc)}</loc>`];
    if (url.lastmod) lines.push(`<lastmod>${xmlEscape(url.lastmod)}</lastmod>`);
    for (const link of url.alternates) {
      lines.push(`<xhtml:link rel="alternate" hreflang="${xmlEscape(link.hreflang)}" href="${xmlEscape(link.href)}"/>`);
    }
    lines.push(`</url>`);
    return lines.join("");
  });
  return [
    XML_DECLARATION,
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...body,
    "</urlset>",
    "",
  ].join("\n");
}

export function renderSitemapIndex(files: readonly { loc: string; lastmod?: string }[]): string {
  const body = files.map(
    (file) => `<sitemap><loc>${xmlEscape(file.loc)}</loc>${file.lastmod ? `<lastmod>${xmlEscape(file.lastmod)}</lastmod>` : ""}</sitemap>`,
  );
  return [XML_DECLARATION, '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...body, "</sitemapindex>", ""].join("\n");
}

/**
 * The slug of one entity per locale, by the storefront rules: own row, else the English
 * slug unless `isTakenElsewhere(locale, englishSlug)` (another entity owns it there).
 */
export function resolveLocaleSlugs(
  own: Partial<Record<LocaleCode, string>>,
  isTakenElsewhere: (locale: LocaleCode, slug: string) => boolean,
): Partial<Record<LocaleCode, string>> {
  const english = own[DEFAULT_LOCALE];
  const slugs: Partial<Record<LocaleCode, string>> = {};
  for (const code of LOCALE_CODES) {
    const slug = own[code] ?? (english && !isTakenElsewhere(code, english) ? english : undefined);
    if (slug) slugs[code] = slug;
  }
  return slugs;
}
