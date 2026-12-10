/**
 * Catalog snapshot for the XML sitemaps (server only): six queries, no per-entity lookups.
 *
 * Listed: visible categories (active, every ancestor active), active products in a visible
 * category, and brands / sellers that have at least one listed product. An entity is
 * listed in a locale when its page renders there: a translation row in that locale or in
 * English (pickTranslation); product and category slugs follow resolveLocaleSlugs (the
 * storefront's getProductSlugs / getCategorySlugs rules).
 *
 * lastmod: products → Product.updatedAt; categories → the newest of the category and the
 * listed products in its subtree; brands / sellers (no updatedAt column) → their newest
 * listed product; home → the newest of everything.
 *
 * getSitemapSnapshot() is cached for an hour (and under the "catalog" tag, so catalog
 * changes refresh it sooner); loadSitemapSnapshot() is the uncached loader.
 */
import type { Locale } from "@prisma/client";
import { unstable_cache } from "next/cache";
import { DEFAULT_LOCALE, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { fromDbLocale } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import { resolveLocaleSlugs, type SitemapSnapshot } from "./sitemap";

export const SITEMAP_REVALIDATE_SECONDS = 3600;
const CATALOG_CACHE_TAG = "catalog";

const iso = (date: Date | null | undefined): string | null => (date ? date.toISOString() : null);
const newer = (a: Date | null | undefined, b: Date | null | undefined): Date | null => (!a ? (b ?? null) : !b || a > b ? a : b);

/** Locales whose page renders: a row in the locale or an English row (pickTranslation). */
function renderedLocales(rowLocales: ReadonlySet<LocaleCode>): LocaleCode[] {
  return rowLocales.has(DEFAULT_LOCALE) ? [...LOCALE_CODES] : LOCALE_CODES.filter((code) => rowLocales.has(code));
}

export async function loadSitemapSnapshot(): Promise<SitemapSnapshot> {
  const [categories, categoryTranslations, products, productTranslations, brands, sellers] = await Promise.all([
    prisma.category.findMany({
      select: { id: true, parentId: true, isActive: true, updatedAt: true },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    }),
    prisma.categoryTranslation.findMany({ select: { categoryId: true, locale: true, slug: true } }),
    prisma.product.findMany({
      where: { isActive: true },
      select: { id: true, categoryId: true, brandId: true, sellerId: true, updatedAt: true },
      orderBy: { id: "asc" },
    }),
    // Rows of inactive products count too: they still own their slug (the storefront 404s on it).
    prisma.productTranslation.findMany({ select: { productId: true, locale: true, slug: true } }),
    prisma.brand.findMany({ select: { id: true, slug: true, translations: { select: { locale: true } } }, orderBy: { slug: "asc" } }),
    prisma.seller.findMany({ select: { id: true, translations: { select: { locale: true } } }, orderBy: { id: "asc" } }),
  ]);

  // Visible categories: active, and every ancestor active (cycle-safe walk).
  const categoryById = new Map(categories.map((row) => [row.id, row]));
  const visible = new Map<number, boolean>();
  const isVisible = (id: number): boolean => {
    const known = visible.get(id);
    if (known !== undefined) return known;
    const chain: number[] = [];
    let result = true;
    for (let current: number | null = id; current !== null; ) {
      const cached = visible.get(current);
      if (cached !== undefined) {
        result = cached;
        break;
      }
      const row = categoryById.get(current);
      if (!row || !row.isActive || chain.includes(current)) {
        result = false;
        break;
      }
      chain.push(current);
      current = row.parentId;
    }
    for (const member of chain) visible.set(member, result);
    return result;
  };
  const depthOf = (id: number): number => {
    let depth = 0;
    for (let current = categoryById.get(id)?.parentId ?? null; current !== null && depth < 10; depth += 1) {
      current = categoryById.get(current)?.parentId ?? null;
    }
    return depth;
  };

  // Slug ownership per locale, for the English-slug fallback.
  const takenSet = (rows: readonly { locale: Locale; slug: string }[]) => new Set(rows.map((row) => `${fromDbLocale(row.locale)}\n${row.slug}`));
  const groupSlugs = <K extends number>(rows: readonly { key: K; locale: Locale; slug: string }[]) => {
    const byKey = new Map<K, Partial<Record<LocaleCode, string>>>();
    for (const row of rows) {
      const slugs = byKey.get(row.key) ?? {};
      slugs[fromDbLocale(row.locale)] = row.slug;
      byKey.set(row.key, slugs);
    }
    return byKey;
  };
  const categoryTaken = takenSet(categoryTranslations);
  const categorySlugs = groupSlugs(categoryTranslations.map((row) => ({ key: row.categoryId, locale: row.locale, slug: row.slug })));
  const productTaken = takenSet(productTranslations);
  const productSlugs = groupSlugs(productTranslations.map((row) => ({ key: row.productId, locale: row.locale, slug: row.slug })));
  const slugsFor = (own: Partial<Record<LocaleCode, string>> | undefined, taken: ReadonlySet<string>) =>
    resolveLocaleSlugs(own ?? {}, (locale, slug) => taken.has(`${locale}\n${slug}`));

  // Listed products and the newest change per category / brand / seller.
  const listedProducts = products.filter((product) => isVisible(product.categoryId) && productSlugs.has(product.id));
  const newestInCategory = new Map<number, Date>();
  const newestForBrand = new Map<number, Date>();
  const newestForSeller = new Map<number, Date>();
  let newestOverall: Date | null = null;
  for (const product of listedProducts) {
    newestOverall = newer(newestOverall, product.updatedAt);
    if (product.brandId !== null) newestForBrand.set(product.brandId, newer(newestForBrand.get(product.brandId), product.updatedAt) as Date);
    newestForSeller.set(product.sellerId, newer(newestForSeller.get(product.sellerId), product.updatedAt) as Date);
    const seen = new Set<number>();
    for (let current: number | null = product.categoryId; current !== null && !seen.has(current); current = categoryById.get(current)?.parentId ?? null) {
      seen.add(current);
      newestInCategory.set(current, newer(newestInCategory.get(current), product.updatedAt) as Date);
    }
  }

  const listedCategories = categories
    .filter((category) => isVisible(category.id) && categorySlugs.has(category.id))
    .map((category) => ({ category, depth: depthOf(category.id) }))
    .sort((a, b) => a.depth - b.depth)
    .map(({ category }) => {
      const lastModified = newer(category.updatedAt, newestInCategory.get(category.id));
      newestOverall = newer(newestOverall, lastModified);
      return { id: category.id, slugs: slugsFor(categorySlugs.get(category.id), categoryTaken), lastModified: iso(lastModified) };
    });

  const localesOf = (rows: readonly { locale: Locale }[]) => renderedLocales(new Set(rows.map((row) => fromDbLocale(row.locale))));

  return {
    homeLastModified: iso(newestOverall),
    categories: listedCategories.filter((category) => Object.keys(category.slugs).length > 0),
    brands: brands
      .filter((brand) => newestForBrand.has(brand.id))
      .map((brand) => ({ slug: brand.slug, locales: localesOf(brand.translations), lastModified: iso(newestForBrand.get(brand.id)) }))
      .filter((brand) => brand.locales.length > 0),
    sellers: sellers
      .filter((seller) => newestForSeller.has(seller.id))
      .map((seller) => ({ id: seller.id, locales: localesOf(seller.translations), lastModified: iso(newestForSeller.get(seller.id)) }))
      .filter((seller) => seller.locales.length > 0),
    products: listedProducts
      .map((product) => ({ id: product.id, slugs: slugsFor(productSlugs.get(product.id), productTaken), lastModified: iso(product.updatedAt) }))
      .filter((product) => Object.keys(product.slugs).length > 0),
  };
}

const loadCached = unstable_cache(loadSitemapSnapshot, ["sitemap-snapshot", "v1"], {
  revalidate: SITEMAP_REVALIDATE_SECONDS,
  tags: [CATALOG_CACHE_TAG],
});

export async function getSitemapSnapshot(): Promise<SitemapSnapshot> {
  return loadCached();
}
