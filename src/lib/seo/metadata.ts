/**
 * Page metadata for the storefront (pure; the server wrapper in page-metadata.ts adds the
 * store name and translated defaults). Every page gets:
 *
 *   - a canonical URL (absolute, the page's own locale and path, plus `query` when the
 *     query is the content, e.g. search) and hreflang alternates for every locale that
 *     has the page, plus x-default (the English page);
 *   - robots: "index" (index, follow, large image previews), "noindex" (noindex, follow:
 *     search, placeholders) or "private" (noindex, nofollow: cart, favorites, account,
 *     checkout, login, order pages);
 *   - Open Graph (type, url, site name, og:locale + alternates, title, description,
 *     images) and a summary_large_image Twitter card with the same texts and images.
 *
 * Next.js replaces a parent's openGraph / twitter object with the child's, so these are
 * always complete. Images default to the locale's generated image (/{locale}/opengraph-image).
 */
import type { Metadata } from "next";
import type { LocaleCode } from "@/config/site";
import { OG_LOCALES, absoluteUrl, hreflangLinks, localizedUrl, samePathInEveryLocale, siteUrl, type LocalizedPaths } from "./urls";

export type RobotsPolicy = "index" | "noindex" | "private";

type Robots = Exclude<NonNullable<Metadata["robots"]>, string>;

export const ROBOTS: Record<RobotsPolicy, Robots> = {
  index: { index: true, follow: true, "max-image-preview": "large" },
  noindex: { index: false, follow: true },
  private: { index: false, follow: false },
};

export interface SeoImage {
  /** Absolute URL or a site path ("/uploads/…", "/en/opengraph-image"). */
  url: string;
  alt: string;
  width?: number;
  height?: number;
}

export const OG_IMAGE_SIZE = { width: 1200, height: 630 } as const;

/**
 * Short content hash (32-bit FNV-1a, base 36) for the ?v= of generated image URLs: next/og
 * answers with a year-long immutable Cache-Control, so a new store name or tagline must
 * change the URL that pages point to.
 */
export function contentVersion(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

const withVersion = (path: string, version: string | undefined) => (version ? `${path}?v=${version}` : path);

/** Path of the generated default image of a locale (src/app/[locale]/opengraph-image.tsx). */
export function defaultOgImagePath(locale: LocaleCode, version?: string): string {
  return withVersion(`/${locale}/opengraph-image`, version);
}

/** The locale's generated image; `alt` (store name + tagline: what the image shows) versions its URL. */
export function defaultOgImage(locale: LocaleCode, alt: string): SeoImage {
  return { url: defaultOgImagePath(locale, contentVersion(alt)), alt, ...OG_IMAGE_SIZE };
}

/** Side of the generated square logo (src/app/[locale]/logo.png/route.tsx). */
export const LOGO_SIZE = 512;

/** Path of the locale's generated logo (Organization JSON-LD), versioned by the store name it shows. */
export function logoPath(locale: LocaleCode, storeName?: string): string {
  return withVersion(`/${locale}/logo.png`, storeName === undefined ? undefined : contentVersion(storeName));
}

/** Longest description emitted; longer texts are cut at a word boundary with "…". */
export const DESCRIPTION_MAX = 300;

/** Collapses whitespace and cuts `text` to `max` characters (at a word boundary when possible). */
export function truncateDescription(text: string | null | undefined, max: number = DESCRIPTION_MAX): string | undefined {
  const clean = text?.replace(/\s+/g, " ").trim();
  if (!clean) return undefined;
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export interface PageMetadataInput {
  locale: LocaleCode;
  /** This page's path without the locale prefix ("" = home, "/c/shoes"). */
  path: string;
  /** The page in each locale (without prefix); default: `path` in every locale. `locale` always maps to `path`. */
  paths?: LocalizedPaths;
  /** Query string kept in the canonical URL and the alternates (search: "q=shoes"). */
  query?: string;
  /** Page title; the root layout's template appends " | <store name>". */
  title?: string;
  /** A title used as is (no template), e.g. the home page. Wins over `title`. */
  absoluteTitle?: string;
  description: string;
  robots: RobotsPolicy;
  /** The locale's store name (og:site_name; og:title when the page has no title). */
  storeName: string;
  /** Open Graph / Twitter images; default: the locale's generated image with `defaultImageAlt`. */
  images?: SeoImage[];
  defaultImageAlt: string;
  /** Site origin; default NEXT_PUBLIC_SITE_URL. */
  origin?: string;
}

export function buildPageMetadata(input: PageMetadataInput): Metadata {
  const origin = input.origin ?? siteUrl();
  const paths: LocalizedPaths = { ...(input.paths ?? samePathInEveryLocale(input.path)), [input.locale]: input.path };
  const query = input.query || undefined;
  const canonical = localizedUrl(input.locale, input.path, origin) + (query ? `?${query}` : "");
  const links = hreflangLinks(paths, { query, origin });
  const images = (input.images && input.images.length > 0 ? input.images : [defaultOgImage(input.locale, input.defaultImageAlt)]).map((image) => ({
    ...image,
    url: absoluteUrl(image.url, origin),
  }));
  const socialTitle = input.absoluteTitle ?? input.title ?? input.storeName;
  const title: Metadata["title"] = input.absoluteTitle ? { absolute: input.absoluteTitle } : input.title;

  return {
    ...(title ? { title } : {}),
    description: input.description,
    alternates: {
      canonical,
      languages: Object.fromEntries(links.map((link) => [link.hreflang, link.href])),
    },
    robots: ROBOTS[input.robots],
    openGraph: {
      type: "website",
      url: canonical,
      siteName: input.storeName,
      locale: OG_LOCALES[input.locale],
      alternateLocale: links
        .map((link) => link.hreflang)
        .filter((code): code is LocaleCode => code !== "x-default" && code !== input.locale)
        .map((code) => OG_LOCALES[code]),
      title: socialTitle,
      description: input.description,
      images,
    },
    twitter: {
      card: "summary_large_image",
      title: socialTitle,
      description: input.description,
      images: images.map((image) => ({ url: image.url, alt: image.alt })),
    },
  };
}
