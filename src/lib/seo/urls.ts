/**
 * Absolute URLs for SEO output: canonical links, hreflang alternates, Open Graph, JSON-LD,
 * sitemaps and robots.txt. The origin is NEXT_PUBLIC_SITE_URL (http://localhost:3000 when
 * unset or invalid); paths are always locale-prefixed ("/en", "/de/c/{slug}").
 * Pure and client-safe.
 */
import { DEFAULT_LOCALE, LOCALE_CODES, type LocaleCode } from "@/config/site";

export const DEFAULT_SITE_URL = "http://localhost:3000";

/** The site origin without a trailing slash, e.g. "https://shop.example.com". */
export function siteUrl(configured: string | undefined = process.env.NEXT_PUBLIC_SITE_URL): string {
  const raw = configured?.trim();
  if (!raw) return DEFAULT_SITE_URL;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return DEFAULT_SITE_URL;
    return url.origin;
  } catch {
    return DEFAULT_SITE_URL;
  }
}

/** "/c/shoes" → "/de/c/shoes"; "" or "/" → "/de" (the locale's home page). */
export function localizedPath(locale: LocaleCode, path: string): string {
  const clean = path === "/" ? "" : path;
  if (clean !== "" && !clean.startsWith("/")) throw new Error(`SEO path must start with "/": ${path}`);
  return `/${locale}${clean}`;
}

/** Absolute URL for a site path ("/en/p/x") or an already absolute http(s) URL (returned as is). */
export function absoluteUrl(pathOrUrl: string, origin: string = siteUrl()): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  return `${origin}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
}

/** Absolute URL of a page in a locale: localizedUrl("de", "/c/shoes") → "https://…/de/c/shoes". */
export function localizedUrl(locale: LocaleCode, path: string, origin: string = siteUrl()): string {
  return absoluteUrl(localizedPath(locale, path), origin);
}

/**
 * Open Graph locale (language_TERRITORY) per URL locale. Keyed by LocaleCode, so a new
 * locale in src/config/site.ts is a type error here until it gets its og:locale.
 */
export const OG_LOCALES: Record<LocaleCode, string> = {
  en: "en_US",
  "pt-BR": "pt_BR",
  ru: "ru_RU",
  bn: "bn_BD",
  es: "es_ES",
  "zh-CN": "zh_CN",
  de: "de_DE",
  fr: "fr_FR",
};

/** Paths of one page per locale, without the locale prefix ("" = home). Locales without the page are absent. */
export type LocalizedPaths = Partial<Record<LocaleCode, string>>;

/** The same path in every locale (home, brand, seller, cart, …). */
export function samePathInEveryLocale(path: string): LocalizedPaths {
  return Object.fromEntries(LOCALE_CODES.map((code) => [code, path])) as LocalizedPaths;
}

/** Paths from per-locale slugs (encoded): slugPaths("/p", { en: "red-dress", de: "rotes-kleid" }) → { en: "/p/red-dress", de: "/p/rotes-kleid" }. */
export function slugPaths(prefix: string, slugs: Partial<Record<LocaleCode, string>>): LocalizedPaths {
  const paths: LocalizedPaths = {};
  for (const code of LOCALE_CODES) {
    const slug = slugs[code];
    if (slug) paths[code] = `${prefix}/${encodeURIComponent(slug)}`;
  }
  return paths;
}

export interface HreflangLink {
  /** A locale code ("pt-BR") or "x-default". */
  hreflang: string;
  href: string;
}

/**
 * hreflang links for a page: every locale that has it, in switcher order, plus x-default
 * (the English page, else the first locale that has one). `query` ("q=shoes") is appended
 * to every URL.
 */
export function hreflangLinks(paths: LocalizedPaths, options: { query?: string; origin?: string } = {}): HreflangLink[] {
  const suffix = options.query ? `?${options.query}` : "";
  const links: HreflangLink[] = [];
  for (const code of LOCALE_CODES) {
    const path = paths[code];
    if (path !== undefined) links.push({ hreflang: code, href: localizedUrl(code, path, options.origin) + suffix });
  }
  const fallback = links.find((link) => link.hreflang === DEFAULT_LOCALE) ?? links[0];
  if (fallback) links.push({ hreflang: "x-default", href: fallback.href });
  return links;
}
