/**
 * schema.org JSON-LD builders (pure; render them with jsonLdScript from src/lib/json-ld.ts,
 * which keeps seller-controlled text from closing the <script> element).
 *
 *   siteJsonLd          Organization + WebSite (with a SearchAction), one @graph on every storefront page
 *   breadcrumbJsonLd    BreadcrumbList: Home → … → the current page (category and product pages)
 *   itemListJsonLd      ItemList of the product URLs a category page lists
 *   productJsonLd       Product with an Offer in the page's display currency and AggregateRating
 *
 * All URLs are absolute. Optional values that are missing are left out (never null), so
 * the output passes Google's rich-result checks (see tests/unit/seo-structured-data.test.ts).
 */
import type { LocaleCode } from "@/config/site";
import { absoluteUrl, localizedUrl, siteUrl } from "./urls";

export const SCHEMA_CONTEXT = "https://schema.org";

/** A JSON-LD node: plain JSON with an @type (nested objects may omit @context). */
export type JsonLdNode = { "@type": string } & { [key: string]: unknown };

/** A top-level JSON-LD document. */
export type JsonLdDocument = { "@context": typeof SCHEMA_CONTEXT } & ({ "@type": string } | { "@graph": JsonLdNode[] }) & { [key: string]: unknown };

/** Drops undefined / null / empty-string values (top level only). */
function compact<T extends Record<string, unknown>>(node: T): T {
  return Object.fromEntries(Object.entries(node).filter(([, value]) => value !== undefined && value !== null && value !== "")) as T;
}

/** The search parameter placeholder in WebSite.potentialAction (Google: urlTemplate + query-input). */
export const SEARCH_TERM_PLACEHOLDER = "search_term_string";

export interface SiteJsonLdInput {
  locale: LocaleCode;
  /** The locale's store name (admin Settings → Store name). */
  storeName: string;
  /** Square logo image (absolute URL or site path). */
  logoUrl: string;
  logoSize?: number;
  origin?: string;
}

/** The organization's stable id (shared by every locale). */
export function organizationId(origin: string = siteUrl()): string {
  return `${origin}/#organization`;
}

export function organizationJsonLd(input: SiteJsonLdInput): JsonLdNode {
  const origin = input.origin ?? siteUrl();
  return {
    "@type": "Organization",
    "@id": organizationId(origin),
    name: input.storeName,
    url: localizedUrl(input.locale, "", origin),
    logo: compact({
      "@type": "ImageObject",
      url: absoluteUrl(input.logoUrl, origin),
      width: input.logoSize,
      height: input.logoSize,
    }),
  };
}

export function webSiteJsonLd(input: Omit<SiteJsonLdInput, "logoUrl" | "logoSize">): JsonLdNode {
  const origin = input.origin ?? siteUrl();
  const home = localizedUrl(input.locale, "", origin);
  return {
    "@type": "WebSite",
    "@id": `${home}#website`,
    name: input.storeName,
    url: home,
    inLanguage: input.locale,
    publisher: { "@id": organizationId(origin) },
    potentialAction: {
      "@type": "SearchAction",
      target: { "@type": "EntryPoint", urlTemplate: `${localizedUrl(input.locale, "/search", origin)}?q={${SEARCH_TERM_PLACEHOLDER}}` },
      "query-input": `required name=${SEARCH_TERM_PLACEHOLDER}`,
    },
  };
}

/** Organization + WebSite in one document (rendered by the storefront layout). */
export function siteJsonLd(input: SiteJsonLdInput): JsonLdDocument {
  return { "@context": SCHEMA_CONTEXT, "@graph": [organizationJsonLd(input), webSiteJsonLd(input)] };
}

export interface BreadcrumbEntry {
  name: string;
  /** Absolute URL of the entry's page. */
  url: string;
}

/** Home → category trail (root first) → optional current page (e.g. the product), as absolute URLs. */
export function catalogBreadcrumbs(input: {
  locale: LocaleCode;
  homeName: string;
  categories: readonly { name: string; slug: string }[];
  current?: BreadcrumbEntry;
  origin?: string;
}): BreadcrumbEntry[] {
  const origin = input.origin ?? siteUrl();
  return [
    { name: input.homeName, url: localizedUrl(input.locale, "", origin) },
    ...input.categories.map((category) => ({ name: category.name, url: localizedUrl(input.locale, `/c/${encodeURIComponent(category.slug)}`, origin) })),
    ...(input.current ? [input.current] : []),
  ];
}

/** BreadcrumbList with positions 1…n; every entry links to its page (Google allows it on the last one too). */
export function breadcrumbJsonLd(entries: readonly BreadcrumbEntry[]): JsonLdDocument {
  return {
    "@context": SCHEMA_CONTEXT,
    "@type": "BreadcrumbList",
    itemListElement: entries.map((entry, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: entry.name,
      item: entry.url,
    })),
  };
}

/** ItemList for a summary page (Google "carousel" format): ListItems with position and url only. */
export function itemListJsonLd(input: { urls: readonly string[]; name?: string }): JsonLdDocument {
  return {
    "@context": SCHEMA_CONTEXT,
    ...compact({
      "@type": "ItemList",
      name: input.name,
      numberOfItems: input.urls.length,
      itemListElement: input.urls.map((url, index) => ({ "@type": "ListItem", position: index + 1, url })),
    }),
  };
}

export interface ProductJsonLdInput {
  /** Absolute URL of the product page in this locale. */
  url: string;
  name: string;
  description?: string;
  /** Absolute URLs or site paths. */
  images: readonly string[];
  sku: string;
  brandName?: string;
  categoryName?: string;
  /** Price shown on the page, in `currency` (the locale's display currency). */
  price: number;
  /** ISO 4217 code. */
  currency: string;
  inStock: boolean;
  sellerName?: string;
  rating: number;
  reviewsCount: number;
  origin?: string;
}

export function productJsonLd(input: ProductJsonLdInput): JsonLdDocument {
  const origin = input.origin ?? siteUrl();
  return {
    "@context": SCHEMA_CONTEXT,
    ...compact({
      "@type": "Product",
      "@id": `${input.url}#product`,
      url: input.url,
      name: input.name,
      image: input.images.length > 0 ? input.images.map((image) => absoluteUrl(image, origin)) : undefined,
      description: input.description,
      sku: input.sku,
      category: input.categoryName,
      brand: input.brandName ? { "@type": "Brand", name: input.brandName } : undefined,
      offers: compact({
        "@type": "Offer",
        url: input.url,
        priceCurrency: input.currency,
        price: input.price,
        availability: input.inStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
        itemCondition: "https://schema.org/NewCondition",
        seller: input.sellerName ? { "@type": "Organization", name: input.sellerName } : undefined,
      }),
      aggregateRating:
        input.reviewsCount > 0 && input.rating > 0
          ? { "@type": "AggregateRating", ratingValue: input.rating, reviewCount: input.reviewsCount, bestRating: 5, worstRating: 1 }
          : undefined,
    }),
  };
}
