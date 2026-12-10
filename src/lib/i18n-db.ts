/**
 * Locale-aware catalog queries (server-side only).
 *
 * Every shopper-facing string lives in a *Translation table keyed by locale.
 * The helpers here fetch the requested locale plus the English fallback and
 * return plain DTOs (numbers instead of Prisma.Decimal) that are safe to pass
 * to client components.
 *
 * Query budget:
 * - List queries `select` only the columns a DTO needs (never a product's
 *   description in a card, never a whole related model).
 * - Categories, attributes / values and brand names come from per-locale lookup
 *   indexes (`getCategoryIndex`, `getAttributeIndex`, `getBrandIndex`: one load per
 *   locale, then every breadcrumb, subtree, sibling list, facet label, variant label
 *   and card brand is resolved in memory), so no query runs per row or per level.
 * - Catalog data cache (tag "catalog", 5 minutes, see CATALOG_CACHE_TAG): the
 *   indexes, listings, facets, search hits and the category / brand / seller
 *   lookups of the dynamic listing pages. Admin writes invalidate it through
 *   revalidateStorefront (src/lib/admin/revalidate.ts). Product pages are ISR, so
 *   their own reads are not data-cached; cart lines are always read live.
 *   Outside the Next.js runtime (tsx scripts, tests) every read goes to the database.
 * - Within one request React `cache()` deduplicates the lookups that layout,
 *   generateMetadata and page share.
 */
import { Prisma, type Locale } from "@prisma/client";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { z } from "zod";
import { DEFAULT_LOCALE, isLocaleCode, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { PRODUCT_SORTS, type ProductSort } from "@/lib/catalog-sort";
import { prisma } from "@/lib/prisma";

// ---------------------------------------------------------------------------
// Locale mapping and translation picking
// ---------------------------------------------------------------------------

/** URL code ("pt-BR") → database enum value ("pt_BR"). */
export function toDbLocale(code: LocaleCode): Locale {
  return code.replace("-", "_") as Locale;
}

/** Database enum value ("pt_BR") → URL code ("pt-BR"). */
export function fromDbLocale(locale: Locale): LocaleCode {
  const code = locale.replace("_", "-");
  return isLocaleCode(code) ? code : DEFAULT_LOCALE;
}

/**
 * Returns the row for `locale`, otherwise the row for `fallback` (English by
 * default), otherwise undefined.
 */
export function pickTranslation<T extends { locale: Locale }>(
  rows: readonly T[],
  locale: LocaleCode,
  fallback: LocaleCode = DEFAULT_LOCALE,
): T | undefined {
  const wanted = toDbLocale(locale);
  const fallbackLocale = toDbLocale(fallback);
  return rows.find((row) => row.locale === wanted) ?? rows.find((row) => row.locale === fallbackLocale);
}

/** `where` fragment that loads only the requested and fallback translation rows. */
export function translationFilter(locale: LocaleCode, fallback: LocaleCode = DEFAULT_LOCALE) {
  return { locale: { in: [...new Set([toDbLocale(locale), toDbLocale(fallback)])] } };
}

const num = (value: Prisma.Decimal | number): number =>
  typeof value === "number" ? value : value.toNumber();

// ---------------------------------------------------------------------------
// Catalog data cache
// ---------------------------------------------------------------------------

/** Data-cache tag of every cached catalog read; `revalidateTag(CATALOG_CACHE_TAG)` drops them all. */
export const CATALOG_CACHE_TAG = "catalog";
/** Backstop: cached catalog reads expire after 5 minutes even without a tag revalidation. */
const CATALOG_CACHE_SECONDS = 300;

/** Errors Next throws when unstable_cache runs outside a Next.js server (tsx scripts). */
function isOutsideNextRuntime(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.message.startsWith("Invariant: incrementalCache missing") || error.message.startsWith("Invariant: static generation store missing"))
  );
}

/**
 * `load` behind the cross-request data cache (tag "catalog"). Arguments are part of
 * the cache key, results must be JSON-serialisable (plain DTOs, no Map / Date / Decimal).
 */
function catalogCached<Args extends unknown[], Result>(name: string, load: (...args: Args) => Promise<Result>): (...args: Args) => Promise<Result> {
  const cached = unstable_cache(load, ["catalog", name, "v1"], { revalidate: CATALOG_CACHE_SECONDS, tags: [CATALOG_CACHE_TAG] });
  return async (...args: Args) => {
    try {
      return await cached(...args);
    } catch (error) {
      if (isOutsideNextRuntime(error)) return load(...args);
      throw error;
    }
  };
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export interface CategoryNode {
  id: number;
  parentId: number | null;
  name: string;
  slug: string;
  imageUrl: string | null;
  iconKey: string | null;
  sortOrder: number;
  children: CategoryNode[];
}

export interface Breadcrumb {
  id: number;
  name: string;
  slug: string;
}

export interface CategoryDetails {
  id: number;
  parentId: number | null;
  name: string;
  slug: string;
  imageUrl: string | null;
  iconKey: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
  /** Root → this category. */
  breadcrumbs: Breadcrumb[];
  children: CategoryNode[];
  /** Other active categories with the same parent (shown as chips on leaf pages). */
  siblings: CategoryNode[];
}

export interface ProductCard {
  id: number;
  sku: string;
  slug: string;
  name: string;
  categoryId: number;
  brand: { id: number; name: string; slug: string } | null;
  /** Price the shopper pays. */
  price: number;
  /** List price (crossed out when a discount applies). */
  basePrice: number;
  discountPercent: number | null;
  rating: number;
  reviewsCount: number;
  soldCount: number;
  deliveryDays: number;
  imageUrl: string | null;
  /**
   * Product images in display order: the first CARD_IMAGE_LIMIT on cards (they cycle
   * through them on hover), all of them on ProductDetails.
   */
  images: string[];
  inStock: boolean;
  /** First variant with stock (or the first variant); used by "add to cart" from a card. */
  defaultVariantId: number | null;
}

/** Images a product card loads at most (ProductCard cycles through them on hover). */
export const CARD_IMAGE_LIMIT = 5;

export interface VariantOption {
  id: number;
  key: string;
  label: string;
  colorHex: string | null;
}

export interface ProductVariantDto {
  id: number;
  sku: string;
  price: number;
  stock: number;
  color: VariantOption | null;
  size: VariantOption | null;
  images: string[];
}

export interface ProductAttributeDto {
  attributeId: number;
  key: string;
  name: string;
  values: VariantOption[];
}

export interface ProductDetails extends ProductCard {
  description: string;
  shortDescription: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
  seller: { id: number; name: string; rating: number; reviewsCount: number; isVerified: boolean; logoUrl: string | null };
  category: Breadcrumb;
  breadcrumbs: Breadcrumb[];
  images: string[];
  /**
   * Alt text of product images in the requested locale (ProductImageTranslation), keyed by
   * image URL; images without a row there are absent (the gallery falls back to the
   * translated product name).
   */
  imageAlts: Record<string, string>;
  /** Language of name / description / meta texts: the requested locale, or English when the product has no row there. */
  textLocale: LocaleCode;
  variants: ProductVariantDto[];
  attributes: ProductAttributeDto[];
}

// ---------------------------------------------------------------------------
// Listing parameters (Zod, so route search params can be validated later)
// ---------------------------------------------------------------------------

export const productFiltersSchema = z.object({
  brandIds: z.array(z.number().int().positive()).optional(),
  priceMin: z.number().nonnegative().optional(),
  priceMax: z.number().nonnegative().optional(),
  /** AttributeValue ids; OR within one attribute, AND across attributes. */
  attributeValueIds: z.array(z.number().int().positive()).optional(),
  /** Only products delivered within this many days. */
  maxDeliveryDays: z.number().int().min(1).max(30).optional(),
  inStock: z.boolean().optional(),
  onSale: z.boolean().optional(),
  minRating: z.number().min(0).max(5).optional(),
});
export type ProductFilters = z.infer<typeof productFiltersSchema>;

/** "relevance" only makes sense with a search query; it falls back to "popular" otherwise. */
export const productSortSchema = z.enum(PRODUCT_SORTS);
export type { ProductSort };

export const DEFAULT_PAGE_SIZE = 24;
export const MAX_PAGE_SIZE = 96;

export interface ProductList {
  items: ProductCard[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  sort: ProductSort;
}

const ORDER_BY: Record<ProductSort, Prisma.ProductOrderByWithRelationInput[]> = {
  relevance: [{ soldCount: "desc" }, { id: "asc" }],
  popular: [{ soldCount: "desc" }, { id: "asc" }],
  newest: [{ createdAt: "desc" }, { id: "desc" }],
  price_asc: [{ salePrice: "asc" }, { id: "asc" }],
  price_desc: [{ salePrice: "desc" }, { id: "asc" }],
  rating: [{ rating: "desc" }, { reviewsCount: "desc" }, { id: "asc" }],
  discount: [{ discountPercent: { sort: "desc", nulls: "last" } }, { id: "asc" }],
};

// ---------------------------------------------------------------------------
// Lookup indexes (categories, attributes, brands)
// ---------------------------------------------------------------------------

interface CategoryIndexRow {
  id: number;
  parentId: number | null;
  isActive: boolean;
  sortOrder: number;
  imageUrl: string | null;
  iconKey: string | null;
  translations: { locale: Locale; name: string; slug: string; metaTitle: string | null; metaDescription: string | null }[];
}

/** Every category (active or not) with its rows in `locale` and English, in sortOrder, id order. */
async function loadCategoryIndexRows(locale: LocaleCode): Promise<CategoryIndexRow[]> {
  return prisma.category.findMany({
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      parentId: true,
      isActive: true,
      sortOrder: true,
      imageUrl: true,
      iconKey: true,
      translations: { where: translationFilter(locale), select: { locale: true, name: true, slug: true, metaTitle: true, metaDescription: true } },
    },
  });
}
const cachedCategoryIndexRows = catalogCached("category-index", loadCategoryIndexRows);

interface CategoryIndex {
  byId: Map<number, CategoryIndexRow>;
  /** Children of a parent id (null = roots), active or not, in sortOrder, id order. */
  childrenOf: Map<number | null, CategoryIndexRow[]>;
}

/** The category index of `locale` (2 queries when not cached; memoised per request). */
const getCategoryIndex = cache(async (locale: LocaleCode): Promise<CategoryIndex> => {
  const rows = await cachedCategoryIndexRows(locale);
  const byId = new Map<number, CategoryIndexRow>();
  const childrenOf = new Map<number | null, CategoryIndexRow[]>();
  for (const row of rows) {
    byId.set(row.id, row);
    const siblings = childrenOf.get(row.parentId) ?? [];
    siblings.push(row);
    childrenOf.set(row.parentId, siblings);
  }
  return { byId, childrenOf };
});

interface AttributeIndexValue {
  id: number;
  attributeId: number;
  key: string;
  colorHex: string | null;
  sortOrder: number;
  translations: { locale: Locale; value: string }[];
}

interface AttributeIndexRow {
  id: number;
  key: string;
  sortOrder: number;
  translations: { locale: Locale; name: string }[];
  values: AttributeIndexValue[];
}

async function loadAttributeIndexRows(locale: LocaleCode): Promise<AttributeIndexRow[]> {
  const rows = await prisma.attribute.findMany({
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      key: true,
      sortOrder: true,
      translations: { where: translationFilter(locale), select: { locale: true, name: true } },
      values: {
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: { id: true, key: true, colorHex: true, sortOrder: true, translations: { where: translationFilter(locale), select: { locale: true, value: true } } },
      },
    },
  });
  return rows.map((row) => ({ ...row, values: row.values.map((value) => ({ ...value, attributeId: row.id })) }));
}
const cachedAttributeIndexRows = catalogCached("attribute-index", loadAttributeIndexRows);

interface AttributeIndex {
  attributes: Map<number, AttributeIndexRow>;
  values: Map<number, AttributeIndexValue>;
  byKey: Map<string, AttributeIndexRow>;
}

/** Attributes and their values with labels in `locale` / English (4 queries when not cached; memoised per request). */
const getAttributeIndex = cache(async (locale: LocaleCode): Promise<AttributeIndex> => {
  const rows = await cachedAttributeIndexRows(locale);
  const attributes = new Map<number, AttributeIndexRow>();
  const values = new Map<number, AttributeIndexValue>();
  const byKey = new Map<string, AttributeIndexRow>();
  for (const row of rows) {
    attributes.set(row.id, row);
    byKey.set(row.key, row);
    for (const value of row.values) values.set(value.id, value);
  }
  return { attributes, values, byKey };
});

interface BrandIndexRow {
  id: number;
  slug: string;
  translations: { locale: Locale; name: string }[];
}

async function loadBrandIndexRows(locale: LocaleCode): Promise<BrandIndexRow[]> {
  return prisma.brand.findMany({ select: { id: true, slug: true, translations: { where: translationFilter(locale), select: { locale: true, name: true } } } });
}
const cachedBrandIndexRows = catalogCached("brand-index", loadBrandIndexRows);

/** A brand with its name in `locale` / English (null when it has neither row). */
interface BrandEntry {
  id: number;
  slug: string;
  name: string | null;
}

/** Brand id → name in `locale` / English (2 queries when not cached; memoised per request). */
const getBrandIndex = cache(async (locale: LocaleCode): Promise<Map<number, BrandEntry>> => {
  const rows = await cachedBrandIndexRows(locale);
  return new Map(rows.map((row) => [row.id, { id: row.id, slug: row.slug, name: pickTranslation(row.translations, locale)?.name ?? null }]));
});

/** The card / cart form of a brand: only with a translated name. */
function brandOf(brands: Map<number, BrandEntry>, brandId: number | null): { id: number; name: string; slug: string } | null {
  const brand = brandId === null ? undefined : brands.get(brandId);
  return brand?.name ? { id: brand.id, name: brand.name, slug: brand.slug } : null;
}

function toVariantOption(value: AttributeIndexValue | undefined, locale: LocaleCode): VariantOption | null {
  if (!value) return null;
  const t = pickTranslation(value.translations, locale);
  return { id: value.id, key: value.key, label: t?.value ?? value.key, colorHex: value.colorHex };
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

function toCategoryNode(row: CategoryIndexRow, locale: LocaleCode): CategoryNode | null {
  const t = pickTranslation(row.translations, locale);
  if (!t) return null;
  return {
    id: row.id,
    parentId: row.parentId,
    name: t.name,
    slug: t.slug,
    imageUrl: row.imageUrl,
    iconKey: row.iconKey,
    sortOrder: row.sortOrder,
    children: [],
  };
}

/** Active categories as a nested tree (root → children → grandchildren). A category below a hidden one is left out. */
export const getCategoryTree = cache(async (locale: LocaleCode): Promise<CategoryNode[]> => {
  const index = await getCategoryIndex(locale);
  const build = (parentId: number | null, seen: Set<number>): CategoryNode[] =>
    (index.childrenOf.get(parentId) ?? []).flatMap((row) => {
      if (!row.isActive || seen.has(row.id)) return [];
      const node = toCategoryNode(row, locale);
      if (!node) return [];
      node.children = build(row.id, new Set(seen).add(row.id));
      return [node];
    });
  return build(null, new Set());
});

/** Root → category breadcrumb trail (at most 3 levels). */
function categoryPath(index: CategoryIndex, categoryId: number, locale: LocaleCode): Breadcrumb[] {
  const trail: Breadcrumb[] = [];
  let currentId: number | null = categoryId;
  for (let depth = 0; currentId !== null && depth < 3; depth += 1) {
    const row = index.byId.get(currentId);
    if (!row) break;
    const t = pickTranslation(row.translations, locale);
    if (t) trail.unshift({ id: row.id, name: t.name, slug: t.slug });
    currentId = row.parentId;
  }
  return trail;
}

/** True when an ancestor of the category (starting at `parentId`) is hidden: the whole subtree is then hidden. */
function hasInactiveAncestor(index: CategoryIndex, parentId: number | null): boolean {
  let currentId = parentId;
  for (let depth = 0; currentId !== null && depth < 3; depth += 1) {
    const row = index.byId.get(currentId);
    if (!row) return false;
    if (!row.isActive) return true;
    currentId = row.parentId;
  }
  return false;
}

const activeNodes = (rows: readonly CategoryIndexRow[], locale: LocaleCode): CategoryNode[] =>
  rows.filter((row) => row.isActive).flatMap((row) => toCategoryNode(row, locale) ?? []);

async function findCategoryBySlug(locale: LocaleCode, slug: string): Promise<CategoryDetails | null> {
  // The database lookup keeps the column's case- / accent-insensitive matching (another
  // spelling of a slug resolves, and the page redirects to the canonical one).
  let ref = await prisma.categoryTranslation.findUnique({ where: { locale_slug: { locale: toDbLocale(locale), slug } }, select: { categoryId: true } });
  if (!ref && locale !== DEFAULT_LOCALE) {
    ref = await prisma.categoryTranslation.findUnique({ where: { locale_slug: { locale: toDbLocale(DEFAULT_LOCALE), slug } }, select: { categoryId: true } });
  }
  if (!ref) return null;
  const index = await getCategoryIndex(locale);
  const category = index.byId.get(ref.categoryId);
  if (!category || !category.isActive || hasInactiveAncestor(index, category.parentId)) return null;
  const t = pickTranslation(category.translations, locale);
  if (!t) return null;

  return {
    id: category.id,
    parentId: category.parentId,
    name: t.name,
    slug: t.slug,
    imageUrl: category.imageUrl,
    iconKey: category.iconKey,
    metaTitle: t.metaTitle,
    metaDescription: t.metaDescription,
    breadcrumbs: categoryPath(index, category.id, locale),
    children: activeNodes(index.childrenOf.get(category.id) ?? [], locale),
    siblings:
      category.parentId === null ? [] : activeNodes((index.childrenOf.get(category.parentId) ?? []).filter((row) => row.id !== category.id), locale),
  };
}
const cachedCategoryBySlug = catalogCached("category-by-slug", findCategoryBySlug);

/**
 * Looks a category up by its slug in the given locale. English fallback (categories
 * created in the admin may not be translated yet): when no row of `locale` has the slug,
 * the ENGLISH row with that slug is used — a category without a row in `locale` renders
 * with its English texts; one that has a row in `locale` comes back with that localized
 * slug, and the page redirects to it (`slug` of the result ≠ the requested slug). A
 * category whose ancestor is hidden is hidden too (null).
 */
export const getCategoryBySlug = cache((locale: LocaleCode, slug: string): Promise<CategoryDetails | null> => cachedCategoryBySlug(locale, slug));

async function findCategorySlugs(categoryId: number): Promise<Partial<Record<LocaleCode, string>>> {
  const rows = await prisma.categoryTranslation.findMany({ where: { categoryId }, select: { locale: true, slug: true } });
  const slugs: Partial<Record<LocaleCode, string>> = {};
  for (const row of rows) slugs[fromDbLocale(row.locale)] = row.slug;
  const english = slugs[DEFAULT_LOCALE];
  const missing = LOCALE_CODES.filter((code) => slugs[code] === undefined);
  if (english && missing.length > 0) {
    const clashes = await prisma.categoryTranslation.findMany({
      where: { slug: english, locale: { in: missing.map(toDbLocale) }, categoryId: { not: categoryId } },
      select: { locale: true },
    });
    const taken = new Set(clashes.map((row) => fromDbLocale(row.locale)));
    for (const code of missing) if (!taken.has(code)) slugs[code] = english;
  }
  return slugs;
}
const cachedCategorySlugs = catalogCached("category-slugs", findCategorySlugs);

/**
 * Slug of one category per locale (hreflang): the locale's own row, otherwise the
 * English slug — getCategoryBySlug answers it there with the English texts — unless
 * another category uses that slug in the locale (then the locale is left out).
 */
export const getCategorySlugs = cache((categoryId: number): Promise<Partial<Record<LocaleCode, string>>> => cachedCategorySlugs(categoryId));

/**
 * The category itself plus every active descendant (used for listings). A parent cycle
 * in the data (prevented by the admin's tree lock, src/lib/admin/catalog.ts) is invalid
 * data: a category already collected is not walked again, so the walk always ends.
 */
function descendantCategoryIds(index: CategoryIndex, categoryId: number): number[] {
  const seen = new Set<number>([categoryId]);
  const queue = [categoryId];
  while (queue.length > 0) {
    const id = queue.shift() as number;
    for (const child of index.childrenOf.get(id) ?? []) {
      if (!child.isActive) continue;
      if (seen.has(child.id)) {
        console.warn(`[i18n-db] category parent cycle at ${child.id}: skipped`);
        continue;
      }
      seen.add(child.id);
      queue.push(child.id);
    }
  }
  return [...seen];
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

/** Columns of a product card: no descriptions, no whole related models (brand names come from the brand index). */
const productCardSelect = (locale: LocaleCode) =>
  ({
    id: true,
    sku: true,
    categoryId: true,
    brandId: true,
    salePrice: true,
    basePrice: true,
    discountPercent: true,
    rating: true,
    reviewsCount: true,
    soldCount: true,
    deliveryDays: true,
    translations: { where: translationFilter(locale), select: { locale: true, name: true, slug: true } },
    images: { orderBy: [{ sortOrder: "asc" as const }, { id: "asc" as const }], take: CARD_IMAGE_LIMIT, select: { url: true } },
    variants: { select: { id: true, stock: true }, orderBy: { id: "asc" as const } },
  }) satisfies Prisma.ProductSelect;

type ProductCardRow = Prisma.ProductGetPayload<{ select: ReturnType<typeof productCardSelect> }>;

function toProductCard(row: ProductCardRow, locale: LocaleCode, brands: Map<number, BrandEntry>): ProductCard | null {
  const t = pickTranslation(row.translations, locale);
  if (!t) return null;
  const defaultVariant = row.variants.find((variant) => variant.stock > 0) ?? row.variants[0];
  return {
    id: row.id,
    sku: row.sku,
    slug: t.slug,
    name: t.name,
    categoryId: row.categoryId,
    brand: brandOf(brands, row.brandId),
    price: num(row.salePrice),
    basePrice: num(row.basePrice),
    discountPercent: row.discountPercent,
    rating: num(row.rating),
    reviewsCount: row.reviewsCount,
    soldCount: row.soldCount,
    deliveryDays: row.deliveryDays,
    imageUrl: row.images[0]?.url ?? null,
    images: row.images.map((image) => image.url),
    inStock: row.variants.some((variant) => variant.stock > 0),
    defaultVariantId: defaultVariant?.id ?? null,
  };
}

/** Card rows → DTOs (rows without a translation in the locale or English are dropped). */
async function toProductCards(rows: readonly ProductCardRow[], locale: LocaleCode): Promise<ProductCard[]> {
  if (rows.length === 0) return [];
  const brands = await getBrandIndex(locale);
  return rows.map((row) => toProductCard(row, locale, brands)).filter((card): card is ProductCard => card !== null);
}

/**
 * Full product page data, looked up by the slug in the given locale (active products only).
 *
 * English fallback: when no product uses `slug` in `locale`, the English row with that
 * slug is accepted too. The returned `slug` is always the product's slug in `locale`
 * (English when the product has no row there), so the page can redirect when it differs
 * from the requested one — e.g. `/ru/p/<english-slug>` of a product that does have a
 * Russian row goes to its Russian slug, while a product with only an English row renders
 * its English text at `/ru/p/<english-slug>`.
 *
 * Product pages are ISR (the page cache holds the result), so this read is not data-cached;
 * React `cache()` shares it between the route's layout, generateMetadata and page.
 */
export const getProductBySlug = cache(async (locale: LocaleCode, slug: string): Promise<ProductDetails | null> => {
  const dbLocale = toDbLocale(locale);
  let ref = await prisma.productTranslation.findUnique({
    where: { locale_slug: { locale: dbLocale, slug } },
    select: { productId: true },
  });
  if (!ref && locale !== DEFAULT_LOCALE) {
    ref = await prisma.productTranslation.findUnique({
      where: { locale_slug: { locale: toDbLocale(DEFAULT_LOCALE), slug } },
      select: { productId: true },
    });
  }
  if (!ref) return null;

  const [row, attributeIndex, brands, categoryIndex] = await Promise.all([
    prisma.product.findFirst({
      where: { id: ref.productId, isActive: true },
      select: {
        id: true,
        sku: true,
        categoryId: true,
        brandId: true,
        salePrice: true,
        basePrice: true,
        discountPercent: true,
        rating: true,
        reviewsCount: true,
        soldCount: true,
        deliveryDays: true,
        translations: {
          where: translationFilter(locale),
          select: { locale: true, name: true, slug: true, description: true, shortDescription: true, metaTitle: true, metaDescription: true },
        },
        seller: {
          select: { id: true, rating: true, reviewsCount: true, isVerified: true, logoUrl: true, translations: { where: translationFilter(locale), select: { locale: true, name: true } } },
        },
        images: {
          orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
          select: { url: true, translations: { where: { locale: dbLocale }, select: { altText: true } } },
        },
        variants: {
          orderBy: { id: "asc" },
          select: { id: true, sku: true, price: true, stock: true, colorValueId: true, sizeValueId: true, images: { orderBy: { sortOrder: "asc" }, select: { url: true } } },
        },
        attributes: { select: { attributeId: true, valueId: true } },
      },
    }),
    getAttributeIndex(locale),
    getBrandIndex(locale),
    getCategoryIndex(locale),
  ]);
  if (!row) return null;

  const t = pickTranslation(row.translations, locale);
  if (!t) return null;
  const card = toProductCard({ ...row, images: row.images.slice(0, CARD_IMAGE_LIMIT), variants: row.variants }, locale, brands);
  if (!card) return null;

  const sellerTranslation = pickTranslation(row.seller.translations, locale);
  const breadcrumbs = categoryPath(categoryIndex, row.categoryId, locale);
  const category = breadcrumbs[breadcrumbs.length - 1] ?? { id: row.categoryId, name: "", slug: "" };

  // Group specs by attribute, keeping the attribute's sort order.
  const groups = new Map<number, ProductAttributeDto & { sortOrder: number }>();
  for (const pa of row.attributes) {
    const attribute = attributeIndex.attributes.get(pa.attributeId);
    const option = toVariantOption(attributeIndex.values.get(pa.valueId), locale);
    if (!attribute || !option) continue;
    const group = groups.get(pa.attributeId) ?? {
      attributeId: pa.attributeId,
      key: attribute.key,
      name: pickTranslation(attribute.translations, locale)?.name ?? attribute.key,
      sortOrder: attribute.sortOrder,
      values: [],
    };
    group.values.push(option);
    groups.set(pa.attributeId, group);
  }
  const attributes: ProductAttributeDto[] = [...groups.values()]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((group) => ({
      attributeId: group.attributeId,
      key: group.key,
      name: group.name,
      values: group.values.sort((a, b) => a.id - b.id),
    }));

  return {
    ...card,
    description: t.description,
    shortDescription: t.shortDescription,
    metaTitle: t.metaTitle,
    metaDescription: t.metaDescription,
    seller: {
      id: row.seller.id,
      name: sellerTranslation?.name ?? "",
      rating: num(row.seller.rating),
      reviewsCount: row.seller.reviewsCount,
      isVerified: row.seller.isVerified,
      logoUrl: row.seller.logoUrl,
    },
    category,
    breadcrumbs,
    images: row.images.map((image) => image.url),
    imageAlts: Object.fromEntries(
      row.images.flatMap((image) => {
        const alt = image.translations[0]?.altText.trim();
        return alt ? [[image.url, alt] as const] : [];
      }),
    ),
    textLocale: fromDbLocale(t.locale),
    variants: row.variants.map((variant) => ({
      id: variant.id,
      sku: variant.sku,
      price: num(variant.price),
      stock: variant.stock,
      color: variant.colorValueId === null ? null : toVariantOption(attributeIndex.values.get(variant.colorValueId), locale),
      size: variant.sizeValueId === null ? null : toVariantOption(attributeIndex.values.get(variant.sizeValueId), locale),
      images: variant.images.map((image) => image.url),
    })),
    attributes,
  };
});

/** What a listing or facet computation is scoped to. */
export interface CatalogScope {
  /** Restrict to this category and all its descendants. */
  categoryId?: number;
  brandId?: number;
  sellerId?: number;
  /** Explicit product ids (e.g. search hits), in relevance order. */
  ids?: number[];
}

export interface ProductListOptions extends CatalogScope {
  /** Full-text / contains search (see `searchProductIds`); resolved to `ids` when `ids` is not given. */
  query?: string;
  filters?: ProductFilters;
  sort?: ProductSort;
  page?: number;
  pageSize?: number;
}

/** A scope as a Prisma `where` and as the equivalent raw SQL condition on `Product p` (the subtree is resolved once). */
async function resolveScope(scope: CatalogScope, locale: LocaleCode): Promise<{ where: Prisma.ProductWhereInput; sql: Prisma.Sql }> {
  const where: Prisma.ProductWhereInput = { isActive: true };
  const parts: Prisma.Sql[] = [Prisma.sql`p.isActive = 1`];
  if (scope.categoryId !== undefined) {
    const ids = descendantCategoryIds(await getCategoryIndex(locale), scope.categoryId);
    where.categoryId = { in: ids };
    parts.push(Prisma.sql`p.categoryId IN (${Prisma.join(ids)})`);
  }
  if (scope.brandId !== undefined) {
    where.brandId = scope.brandId;
    parts.push(Prisma.sql`p.brandId = ${scope.brandId}`);
  }
  if (scope.sellerId !== undefined) {
    where.sellerId = scope.sellerId;
    parts.push(Prisma.sql`p.sellerId = ${scope.sellerId}`);
  }
  if (scope.ids !== undefined) {
    where.id = { in: scope.ids };
    parts.push(scope.ids.length > 0 ? Prisma.sql`p.id IN (${Prisma.join(scope.ids)})` : Prisma.sql`1 = 0`);
  }
  return { where, sql: Prisma.join(parts, " AND ") };
}

async function filtersWhere(filters: ProductFilters, locale: LocaleCode): Promise<Prisma.ProductWhereInput> {
  const where: Prisma.ProductWhereInput = {};
  if (filters.brandIds?.length) where.brandId = { in: filters.brandIds };
  if (filters.priceMin !== undefined || filters.priceMax !== undefined) {
    // Exact decimals: a JS number such as 90.74 would be bound as 90.73999999999999 and drop the
    // product priced 90.74 (display-currency ranges come back as 2-decimal USD bounds).
    const cents = (value: number | undefined) => (value === undefined ? undefined : new Prisma.Decimal(value).toDecimalPlaces(2));
    where.salePrice = { gte: cents(filters.priceMin), lte: cents(filters.priceMax) };
  }
  if (filters.maxDeliveryDays !== undefined) where.deliveryDays = { lte: filters.maxDeliveryDays };
  if (filters.onSale) where.discountPercent = { gt: 0 };
  if (filters.minRating !== undefined) where.rating = { gte: filters.minRating };
  if (filters.inStock) where.variants = { some: { stock: { gt: 0 } } };
  if (filters.attributeValueIds?.length) {
    // Value → attribute from the attribute index (unknown ids are ignored, as before).
    const { values } = await getAttributeIndex(locale);
    const byAttribute = new Map<number, number[]>();
    for (const id of new Set(filters.attributeValueIds)) {
      const value = values.get(id);
      if (!value) continue;
      const list = byAttribute.get(value.attributeId) ?? [];
      list.push(id);
      byAttribute.set(value.attributeId, list);
    }
    where.AND = [...byAttribute.values()].map((ids) => ({ attributes: { some: { valueId: { in: ids } } } }));
  }
  return where;
}

async function findProducts(locale: LocaleCode, options: ProductListOptions = {}): Promise<ProductList> {
  const { categoryId, brandId, sellerId, query, filters = {}, page = 1, pageSize = DEFAULT_PAGE_SIZE } = options;
  const safePage = Math.max(1, Math.floor(page));
  const safePageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(pageSize)));

  let ids = options.ids;
  const trimmedQuery = query?.trim();
  if (ids === undefined && trimmedQuery) ids = await searchProductIds(locale, trimmedQuery);

  const sort: ProductSort = options.sort === "relevance" && ids === undefined ? "popular" : (options.sort ?? "popular");
  const [scope, filter] = await Promise.all([resolveScope({ categoryId, brandId, sellerId, ids }, locale), filtersWhere(filters, locale)]);
  const where: Prisma.ProductWhereInput = { AND: [scope.where, filter] };

  const finish = async (rows: ProductCardRow[], total: number): Promise<ProductList> => ({
    items: await toProductCards(rows, locale),
    total,
    page: safePage,
    pageSize: safePageSize,
    pageCount: Math.max(1, Math.ceil(total / safePageSize)),
    sort,
  });

  if (sort === "relevance" && ids !== undefined) {
    // Keep the search ranking: filter the ranked ids, slice the page, then load those rows.
    const matching = await prisma.product.findMany({ where, select: { id: true } });
    const allowed = new Set(matching.map((row) => row.id));
    const ordered = ids.filter((id) => allowed.has(id));
    const pageIds = ordered.slice((safePage - 1) * safePageSize, safePage * safePageSize);
    const rows = pageIds.length > 0 ? await prisma.product.findMany({ where: { id: { in: pageIds } }, select: productCardSelect(locale) }) : [];
    const byId = new Map(rows.map((row) => [row.id, row]));
    return finish(pageIds.map((id) => byId.get(id)).filter((row): row is ProductCardRow => row !== undefined), ordered.length);
  }

  const [total, rows] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      orderBy: ORDER_BY[sort],
      skip: (safePage - 1) * safePageSize,
      take: safePageSize,
      select: productCardSelect(locale),
    }),
  ]);
  return finish(rows, total);
}
const cachedProducts = catalogCached("products", findProducts);

/**
 * Paginated product cards across the catalog, optionally limited to a category
 * (including its subcategories), a brand, a search query or explicit ids.
 * `filters.attributeValueIds` are OR-ed within an attribute and AND-ed across attributes.
 * Sort "relevance" keeps the order of `ids` (search ranking) and falls back to "popular".
 * Data-cached (tag "catalog").
 */
export function listProducts(locale: LocaleCode, options: ProductListOptions = {}): Promise<ProductList> {
  return cachedProducts(locale, options);
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** Locales whose scripts the InnoDB tokenizer handles poorly: always use LIKE for them. */
const LIKE_ONLY_LOCALES: ReadonlySet<LocaleCode> = new Set<LocaleCode>(["bn", "zh-CN"]);
/** InnoDB ignores tokens shorter than innodb_ft_min_token_size (3). */
const FULLTEXT_MIN_TOKEN = 3;
const SEARCH_LIMIT = 500;

/** Boolean-mode expression: every token required, prefix-matched ("+dres* +red*"). */
function booleanQuery(query: string): string | null {
  const tokens = query
    .toLowerCase()
    .split(/[\s,;:!?()"'+\-<>~*@]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= FULLTEXT_MIN_TOKEN);
  return tokens.length > 0 ? tokens.map((token) => `+${token}*`).join(" ") : null;
}

async function findSearchProductIds(locale: LocaleCode, query: string, limit = SEARCH_LIMIT): Promise<number[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const locales = [...new Set([toDbLocale(locale), toDbLocale(DEFAULT_LOCALE)])];
  const scores = new Map<number, number>();
  const bump = (id: number, score: number) => scores.set(id, (scores.get(id) ?? 0) + score);

  const expression = LIKE_ONLY_LOCALES.has(locale) ? null : booleanQuery(trimmed);
  const [direct, brands, categories] = await Promise.all([
    expression
      ? prisma.$queryRaw<{ id: number; score: number }[]>`
          SELECT pt.productId AS id,
                 MAX(MATCH(pt.name, pt.shortDescription) AGAINST (${expression} IN BOOLEAN MODE)) AS score
          FROM ProductTranslation pt
          JOIN Product p ON p.id = pt.productId
          WHERE p.isActive = 1
            AND pt.locale IN (${Prisma.join(locales)})
            AND MATCH(pt.name, pt.shortDescription) AGAINST (${expression} IN BOOLEAN MODE)
          GROUP BY pt.productId
          ORDER BY score DESC
          LIMIT ${limit}`.then((rows) => rows.map((row) => ({ id: row.id, score: 10 + Number(row.score) })))
      : prisma.productTranslation
          .findMany({
            where: {
              locale: { in: locales },
              product: { isActive: true },
              OR: [{ name: { contains: trimmed } }, { shortDescription: { contains: trimmed } }],
            },
            select: { productId: true, name: true },
            take: limit,
          })
          .then((rows) => rows.map((row) => ({ id: row.productId, score: row.name.toLowerCase().includes(trimmed.toLowerCase()) ? 10 : 5 }))),
    // Brand and category name matches (lower weight than a direct hit).
    prisma.brandTranslation.findMany({ where: { locale: { in: locales }, name: { contains: trimmed } }, select: { brandId: true } }),
    prisma.categoryTranslation.findMany({ where: { locale: { in: locales }, name: { contains: trimmed } }, select: { categoryId: true } }),
  ]);
  for (const hit of direct) bump(hit.id, hit.score);

  const categoryIds = new Set<number>();
  if (categories.length > 0) {
    const index = await getCategoryIndex(locale);
    for (const c of new Set(categories.map((row) => row.categoryId))) for (const id of descendantCategoryIds(index, c)) categoryIds.add(id);
  }
  const [brandProducts, categoryProducts] = await Promise.all([
    brands.length > 0
      ? prisma.product.findMany({ where: { isActive: true, brandId: { in: [...new Set(brands.map((b) => b.brandId))] } }, select: { id: true }, take: limit })
      : Promise.resolve([]),
    categoryIds.size > 0
      ? prisma.product.findMany({ where: { isActive: true, categoryId: { in: [...categoryIds] } }, select: { id: true }, orderBy: { soldCount: "desc" }, take: limit })
      : Promise.resolve([]),
  ]);
  for (const row of brandProducts) bump(row.id, 4);
  for (const row of categoryProducts) bump(row.id, 2);

  if (scores.size === 0) return [];
  const popularity = await prisma.product.findMany({
    where: { id: { in: [...scores.keys()] } },
    select: { id: true, soldCount: true },
  });
  const sold = new Map(popularity.map((row) => [row.id, row.soldCount]));
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || (sold.get(b[0]) ?? 0) - (sold.get(a[0]) ?? 0) || a[0] - b[0])
    .slice(0, limit)
    .map(([id]) => id);
}
const cachedSearchProductIds = catalogCached("search-ids", findSearchProductIds);

/**
 * Ranked product ids for a free-text query in the given locale (English rows
 * are searched too, so Latin brand/type names work in every locale):
 * FULLTEXT MATCH … AGAINST in BOOLEAN MODE for queries with a token ≥ 3 chars
 * (except bn / zh-CN), otherwise accent- and case-insensitive LIKE; plus
 * products whose brand or category name matches. Data-cached (tag "catalog").
 */
export function searchProductIds(locale: LocaleCode, query: string, limit = SEARCH_LIMIT): Promise<number[]> {
  return cachedSearchProductIds(locale, query, limit);
}

export interface SuggestProduct {
  id: number;
  slug: string;
  /** Product name without the brand (render as "<b>brandName</b> / name"). */
  name: string;
  brandName: string | null;
  imageUrl: string | null;
  price: number;
}

export interface SuggestCategory {
  id: number;
  slug: string;
  name: string;
}

/** Header search dropdown data: top products and matching categories. */
export async function getSuggestions(
  locale: LocaleCode,
  query: string,
  limits = { products: 6, categories: 4 },
): Promise<{ products: SuggestProduct[]; categories: SuggestCategory[] }> {
  const trimmed = query.trim();
  if (!trimmed) return { products: [], categories: [] };
  const [ids, categoryRows] = await Promise.all([
    searchProductIds(locale, trimmed, 50),
    prisma.categoryTranslation.findMany({
      where: { locale: toDbLocale(locale), name: { contains: trimmed }, category: { isActive: true } },
      select: { categoryId: true, name: true, slug: true },
      take: limits.categories,
    }),
  ]);
  const topIds = ids.slice(0, limits.products);
  const rows = topIds.length
    ? await prisma.product.findMany({ where: { id: { in: topIds } }, select: { ...productCardSelect(locale), images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true } } } })
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const cards = await toProductCards(
    topIds.map((id) => byId.get(id)).filter((row): row is ProductCardRow => row !== undefined),
    locale,
  );
  return {
    products: cards.map((card) => ({
      id: card.id,
      slug: card.slug,
      name: card.name,
      brandName: card.brand?.name ?? null,
      imageUrl: card.imageUrl,
      price: card.price,
    })),
    categories: categoryRows.map((row) => ({ id: row.categoryId, slug: row.slug, name: row.name })),
  };
}

// ---------------------------------------------------------------------------
// Facets
// ---------------------------------------------------------------------------

export interface FacetOption {
  id: number;
  key: string;
  label: string;
  count: number;
  colorHex: string | null;
}

export interface FacetAttribute {
  attributeId: number;
  key: string;
  name: string;
  options: FacetOption[];
}

export interface CatalogFacets {
  total: number;
  price: { min: number; max: number } | null;
  brands: FacetOption[];
  /** color, then the second axis (size or storage), then ram — only those present in the scope. */
  attributes: FacetAttribute[];
  delivery: { tomorrow: number; upTo3: number };
  rating4: number;
  discount: number;
  inStock: number;
}

const FACET_ATTRIBUTE_KEYS = ["color", "size", "storage", "ram"];

/** BigInt / Decimal / number / null from a raw aggregate → number. */
const rawNumber = (value: unknown): number => (value === null || value === undefined ? 0 : Number(typeof value === "object" ? String(value) : value));

async function findCatalogFacets(locale: LocaleCode, scope: CatalogScope): Promise<CatalogFacets> {
  const [{ where, sql: condition }, attributeIndex] = await Promise.all([resolveScope(scope, locale), getAttributeIndex(locale)]);
  const facetAttributeIds = FACET_ATTRIBUTE_KEYS.flatMap((key) => attributeIndex.byKey.get(key)?.id ?? []);
  const [totals, brandGroups, valueGroups, brands] = await Promise.all([
    // Every scalar facet in one pass over the scope.
    prisma.$queryRaw<{ total: unknown; minPrice: unknown; maxPrice: unknown; tomorrow: unknown; upTo3: unknown; rating4: unknown; discount: unknown; inStock: unknown }[]>`
      SELECT COUNT(*) AS total,
             MIN(p.salePrice) AS minPrice,
             MAX(p.salePrice) AS maxPrice,
             SUM(p.deliveryDays <= 1) AS tomorrow,
             SUM(p.deliveryDays <= 3) AS upTo3,
             SUM(p.rating >= 4) AS rating4,
             SUM(p.discountPercent > 0) AS discount,
             SUM(EXISTS (SELECT 1 FROM ProductVariant v WHERE v.productId = p.id AND v.stock > 0)) AS inStock
      FROM Product p
      WHERE ${condition}`,
    prisma.product.groupBy({ by: ["brandId"], where: { ...where, brandId: { not: null } }, _count: { _all: true } }),
    facetAttributeIds.length > 0
      ? prisma.productAttribute.groupBy({ by: ["valueId"], where: { product: where, attributeId: { in: facetAttributeIds } }, _count: { _all: true } })
      : Promise.resolve([]),
    getBrandIndex(locale),
  ]);
  const row = totals[0];
  const total = rawNumber(row?.total);

  const brandOptions: FacetOption[] = brandGroups
    .flatMap((group) => {
      const brand = group.brandId === null ? undefined : brands.get(group.brandId);
      return brand ? [{ id: brand.id, key: brand.slug, label: brand.name ?? brand.slug, count: group._count._all, colorHex: null }] : [];
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, locale));

  // Options in attribute order, then value order (the index is sorted that way).
  const valueCount = new Map(valueGroups.map((group) => [group.valueId, group._count._all]));
  const attributes: FacetAttribute[] = [];
  for (const attribute of attributeIndex.attributes.values()) {
    const options = attribute.values.flatMap((value) => {
      const count = valueCount.get(value.id);
      if (count === undefined) return [];
      return [{ id: value.id, key: value.key, label: pickTranslation(value.translations, locale)?.value ?? value.key, count, colorHex: value.colorHex }];
    });
    if (options.length > 0) {
      attributes.push({ attributeId: attribute.id, key: attribute.key, name: pickTranslation(attribute.translations, locale)?.name ?? attribute.key, options });
    }
  }

  return {
    total,
    price: total > 0 && row?.minPrice != null && row?.maxPrice != null ? { min: Math.floor(rawNumber(row.minPrice)), max: Math.ceil(rawNumber(row.maxPrice)) } : null,
    brands: brandOptions,
    attributes,
    delivery: { tomorrow: rawNumber(row?.tomorrow), upTo3: rawNumber(row?.upTo3) },
    rating4: rawNumber(row?.rating4),
    discount: rawNumber(row?.discount),
    inStock: rawNumber(row?.inStock),
  };
}
const cachedCatalogFacets = catalogCached("facets", findCatalogFacets);

/**
 * Filter options with counts, computed from every active product in the scope (not from
 * the applied filters). Data-cached (tag "catalog").
 */
export function getCatalogFacets(locale: LocaleCode, scope: CatalogScope): Promise<CatalogFacets> {
  return cachedCatalogFacets(locale, scope);
}

// ---------------------------------------------------------------------------
// Brands
// ---------------------------------------------------------------------------

export interface BrandDetails {
  id: number;
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
}

async function findBrandBySlug(locale: LocaleCode, slug: string): Promise<BrandDetails | null> {
  const row = await prisma.brand.findUnique({
    where: { slug },
    select: { id: true, slug: true, logoUrl: true, translations: { where: translationFilter(locale), select: { locale: true, name: true, description: true } } },
  });
  if (!row) return null;
  const t = pickTranslation(row.translations, locale);
  if (!t) return null;
  return { id: row.id, slug: row.slug, name: t.name, description: t.description, logoUrl: row.logoUrl };
}
const cachedBrandBySlug = catalogCached("brand-by-slug", findBrandBySlug);

/** Brand page lookup (data-cached, tag "catalog"; memoised per request). */
export const getBrandBySlug = cache((locale: LocaleCode, slug: string): Promise<BrandDetails | null> => cachedBrandBySlug(locale, slug));

// ---------------------------------------------------------------------------
// Product page helpers: slugs, similar products, batches
// ---------------------------------------------------------------------------

/**
 * Slug of one product per locale (hreflang alternates, `/p/{id}` redirects): the
 * locale's own row, otherwise the English slug — `getProductBySlug` answers it there with
 * the English text — unless another product uses that slug in the locale (its own row
 * wins the lookup, so the URL would show the other product): then the locale is left out
 * (like getCategorySlugs). Returns {} for a missing product, and for an inactive one
 * when `activeOnly` is set. Memoised per request.
 */
export const getProductSlugs = cache(async (productId: number, options: { activeOnly?: boolean } = {}): Promise<Partial<Record<LocaleCode, string>>> => {
  if (!Number.isSafeInteger(productId) || productId <= 0 || productId > 2_147_483_647) return {};
  const rows = await prisma.productTranslation.findMany({
    where: { productId, ...(options.activeOnly ? { product: { isActive: true } } : {}) },
    select: { locale: true, slug: true },
  });
  const slugs: Partial<Record<LocaleCode, string>> = {};
  for (const row of rows) slugs[fromDbLocale(row.locale)] = row.slug;
  const english = slugs[DEFAULT_LOCALE];
  const missing = LOCALE_CODES.filter((code) => slugs[code] === undefined);
  if (english && missing.length > 0) {
    // Any other product's row counts, active or not: getProductBySlug finds it first and then 404s.
    const clashes = await prisma.productTranslation.findMany({
      where: { slug: english, locale: { in: missing.map(toDbLocale) }, productId: { not: productId } },
      select: { locale: true },
    });
    const taken = new Set(clashes.map((row) => fromDbLocale(row.locale)));
    for (const code of missing) if (!taken.has(code)) slugs[code] = english;
  }
  return slugs;
});

/**
 * Other popular products from the same (leaf) category, topped up from sibling leaves
 * (leaves hold only a few products): the ids of both come in parallel, then one card load.
 */
export async function getSimilarProducts(locale: LocaleCode, productId: number, categoryId: number, limit = 12): Promise<ProductCard[]> {
  const orderBy: Prisma.ProductOrderByWithRelationInput[] = [{ soldCount: "desc" }, { id: "asc" }];
  const index = await getCategoryIndex(locale);
  const parentId = index.byId.get(categoryId)?.parentId ?? null;
  const siblingIds = parentId === null ? [] : (index.childrenOf.get(parentId) ?? []).filter((row) => row.isActive && row.id !== categoryId).map((row) => row.id);
  const [sameLeaf, fromSiblings] = await Promise.all([
    prisma.product.findMany({ where: { isActive: true, categoryId, id: { not: productId } }, orderBy, take: limit, select: { id: true } }),
    siblingIds.length > 0
      ? prisma.product.findMany({ where: { isActive: true, categoryId: { in: siblingIds }, id: { not: productId } }, orderBy, take: limit, select: { id: true } })
      : Promise.resolve([]),
  ]);
  const ids = [...sameLeaf, ...fromSiblings].map((row) => row.id).slice(0, limit);
  return getProductsByIds(locale, ids);
}

/** Product cards for explicit ids, in the given order (favorites, recently viewed). */
export async function getProductsByIds(locale: LocaleCode, ids: number[]): Promise<ProductCard[]> {
  if (ids.length === 0) return [];
  const rows = await prisma.product.findMany({ where: { id: { in: ids }, isActive: true }, select: productCardSelect(locale) });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return toProductCards(
    ids.map((id) => byId.get(id)).filter((row): row is ProductCardRow => row !== undefined),
    locale,
  );
}

// ---------------------------------------------------------------------------
// Sellers
// ---------------------------------------------------------------------------

export interface SellerDetails {
  id: number;
  name: string;
  about: string | null;
  rating: number;
  reviewsCount: number;
  isVerified: boolean;
  logoUrl: string | null;
}

async function findSellerById(locale: LocaleCode, id: number): Promise<SellerDetails | null> {
  // An INT id: anything else (e.g. /seller/99999999999) is not found rather than a query error.
  if (!Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647) return null;
  const row = await prisma.seller.findUnique({
    where: { id },
    select: {
      id: true,
      rating: true,
      reviewsCount: true,
      isVerified: true,
      logoUrl: true,
      translations: { where: translationFilter(locale), select: { locale: true, name: true, about: true } },
    },
  });
  if (!row) return null;
  const t = pickTranslation(row.translations, locale);
  if (!t) return null;
  return {
    id: row.id,
    name: t.name,
    about: t.about,
    rating: num(row.rating),
    reviewsCount: row.reviewsCount,
    isVerified: row.isVerified,
    logoUrl: row.logoUrl,
  };
}
const cachedSellerById = catalogCached("seller-by-id", findSellerById);

/** Seller page lookup (data-cached, tag "catalog"; memoised per request). */
export const getSellerById = cache((locale: LocaleCode, id: number): Promise<SellerDetails | null> => cachedSellerById(locale, id));

// ---------------------------------------------------------------------------
// Reviews and questions
// ---------------------------------------------------------------------------

export interface ReviewAuthor {
  name: string;
  initials: string;
}

export interface ReviewDto {
  id: number;
  rating: number;
  text: string | null;
  photos: string[];
  locale: LocaleCode;
  helpfulCount: number;
  /** ISO date string (safe to pass to client components). */
  createdAt: string;
  author: ReviewAuthor;
  /** Public reply from the store (admin moderation), shown under the review; null when there is none. */
  storeReply: { text: string; createdAt: string | null } | null;
}

export interface ReviewSummary {
  average: number;
  total: number;
  /** Index 0 = 1 star … index 4 = 5 stars. */
  distribution: number[];
  withPhotos: number;
}

export type ReviewSort = "newest" | "helpful";

export interface ReviewListOptions {
  stars?: number;
  withPhotos?: boolean;
  sort?: ReviewSort;
  page?: number;
  pageSize?: number;
}

export interface ReviewList {
  items: ReviewDto[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

function authorOf(user: { name: string | null }): ReviewAuthor {
  const name = user.name?.trim() || "—";
  const initials = name
    .split(/\s+/)
    .map((part) => part.replace(/[.*]/g, "").charAt(0))
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toLocaleUpperCase();
  return { name, initials: initials || name.charAt(0).toLocaleUpperCase() };
}

function photosOf(value: Prisma.JsonValue | null): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/** Star distribution, average and photo count of the approved reviews (2 queries; the average comes from the distribution). */
export async function getReviewSummary(productId: number): Promise<ReviewSummary> {
  const [groups, withPhotos] = await Promise.all([
    prisma.review.groupBy({ by: ["rating"], where: { productId, isApproved: true }, _count: { _all: true } }),
    prisma.review.count({ where: { productId, isApproved: true, photos: { not: Prisma.DbNull } } }),
  ]);
  const distribution = [0, 0, 0, 0, 0];
  let total = 0;
  let sum = 0;
  for (const group of groups) {
    total += group._count._all;
    sum += group.rating * group._count._all;
    if (group.rating >= 1 && group.rating <= 5) distribution[group.rating - 1] = group._count._all;
  }
  return {
    average: total > 0 ? Math.round((sum / total) * 10) / 10 : 0,
    total,
    distribution,
    withPhotos,
  };
}

export async function getReviews(productId: number, options: ReviewListOptions = {}): Promise<ReviewList> {
  const { stars, withPhotos, sort = "newest", page = 1, pageSize = 10 } = options;
  const safePage = Math.max(1, Math.floor(page));
  const where: Prisma.ReviewWhereInput = { productId, isApproved: true };
  if (stars !== undefined) where.rating = stars;
  if (withPhotos) where.photos = { not: Prisma.DbNull };
  const orderBy: Prisma.ReviewOrderByWithRelationInput[] =
    sort === "helpful" ? [{ helpfulCount: "desc" }, { createdAt: "desc" }] : [{ createdAt: "desc" }, { id: "desc" }];
  const [total, rows] = await Promise.all([
    prisma.review.count({ where }),
    prisma.review.findMany({
      where,
      orderBy,
      skip: (safePage - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        rating: true,
        text: true,
        photos: true,
        locale: true,
        helpfulCount: true,
        createdAt: true,
        storeReply: true,
        storeReplyAt: true,
        user: { select: { name: true } },
      },
    }),
  ]);
  return {
    items: rows.map((row) => ({
      id: row.id,
      rating: row.rating,
      text: row.text,
      photos: photosOf(row.photos),
      locale: fromDbLocale(row.locale),
      helpfulCount: row.helpfulCount,
      createdAt: row.createdAt.toISOString(),
      author: authorOf(row.user),
      storeReply: row.storeReply?.trim() ? { text: row.storeReply, createdAt: row.storeReplyAt?.toISOString() ?? null } : null,
    })),
    total,
    page: safePage,
    pageSize,
    pageCount: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export interface AnswerDto {
  id: number;
  text: string;
  createdAt: string;
  /** Written by staff on behalf of the store: shown as the store with an "official" badge. */
  isOfficial: boolean;
  /** The customer who answered; null for official answers (the staff account's name stays private). */
  author: ReviewAuthor | null;
}

export interface QuestionDto {
  id: number;
  text: string;
  locale: LocaleCode;
  createdAt: string;
  author: ReviewAuthor;
  answers: AnswerDto[];
}

export async function getQuestions(productId: number, limit = 20): Promise<QuestionDto[]> {
  const rows = await prisma.question.findMany({
    where: { productId, isApproved: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    select: {
      id: true,
      text: true,
      locale: true,
      createdAt: true,
      user: { select: { name: true } },
      answers: {
        orderBy: { createdAt: "asc" },
        select: { id: true, text: true, createdAt: true, isOfficial: true, user: { select: { name: true } } },
      },
    },
  });
  return rows.map((row) => ({
    id: row.id,
    text: row.text,
    locale: fromDbLocale(row.locale),
    createdAt: row.createdAt.toISOString(),
    author: authorOf(row.user),
    answers: row.answers.map((answer) => ({
      id: answer.id,
      text: answer.text,
      createdAt: answer.createdAt.toISOString(),
      isOfficial: answer.isOfficial,
      author: answer.isOfficial ? null : authorOf(answer.user),
    })),
  }));
}

// ---------------------------------------------------------------------------
// Cart lines (prices and stock always re-read from the database)
// ---------------------------------------------------------------------------

export interface CartLineRequest {
  productId: number;
  variantId: number | null;
}

export interface CartLineDto {
  productId: number;
  variantId: number | null;
  name: string;
  slug: string;
  imageUrl: string | null;
  brandName: string | null;
  /** Current price the shopper pays (variant price). */
  price: number;
  /** List price, for the strike-through. */
  basePrice: number;
  discountPercent: number | null;
  stock: number;
  color: VariantOption | null;
  /** Second axis with the attribute's translated name (size or storage). */
  secondAxis: { name: string; option: VariantOption } | null;
  seller: { id: number; name: string };
  /** False when the product/variant no longer exists or is inactive. */
  available: boolean;
}

/**
 * Resolves cart entries to current product/variant data in the given locale. Prices and
 * stock are read live (never data-cached); labels (brand, colour, size) come from the indexes.
 */
export async function getCartLines(locale: LocaleCode, items: CartLineRequest[]): Promise<CartLineDto[]> {
  const productIds = [...new Set(items.map((item) => item.productId))];
  if (productIds.length === 0) return [];
  const rows = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: {
      id: true,
      isActive: true,
      brandId: true,
      salePrice: true,
      basePrice: true,
      discountPercent: true,
      translations: { where: translationFilter(locale), select: { locale: true, name: true, slug: true } },
      seller: { select: { id: true, translations: { where: translationFilter(locale), select: { locale: true, name: true } } } },
      images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true } },
      variants: {
        orderBy: { id: "asc" },
        select: { id: true, price: true, stock: true, colorValueId: true, sizeValueId: true, images: { orderBy: { sortOrder: "asc" }, take: 1, select: { url: true } } },
      },
    },
  });
  if (rows.length === 0) return [];
  const [attributeIndex, brands] = await Promise.all([getAttributeIndex(locale), getBrandIndex(locale)]);
  const byId = new Map(rows.map((row) => [row.id, row]));

  return items.flatMap((item) => {
    const row = byId.get(item.productId);
    if (!row) return [];
    const t = pickTranslation(row.translations, locale);
    if (!t) return [];
    const variant =
      item.variantId === null
        ? (row.variants.find((v) => v.stock > 0) ?? row.variants[0])
        : row.variants.find((v) => v.id === item.variantId);
    const sizeValue = variant?.sizeValueId == null ? undefined : attributeIndex.values.get(variant.sizeValueId);
    const sizeAttribute = sizeValue ? attributeIndex.attributes.get(sizeValue.attributeId) : undefined;
    const secondAxisName = sizeAttribute ? pickTranslation(sizeAttribute.translations, locale)?.name : undefined;
    const secondAxisOption = toVariantOption(sizeValue, locale);
    const salePrice = num(row.salePrice);
    const variantPrice = variant ? num(variant.price) : salePrice;
    return [
      {
        productId: row.id,
        variantId: item.variantId,
        name: t.name,
        slug: t.slug,
        imageUrl: variant?.images[0]?.url ?? row.images[0]?.url ?? null,
        brandName: brandOf(brands, row.brandId)?.name ?? null,
        price: variantPrice,
        // Keep the product's discount ratio for the strike-through price of a variant.
        basePrice: salePrice > 0 ? Math.round((num(row.basePrice) * variantPrice) / salePrice * 100) / 100 : variantPrice,
        discountPercent: row.discountPercent,
        stock: variant?.stock ?? 0,
        color: variant?.colorValueId == null ? null : toVariantOption(attributeIndex.values.get(variant.colorValueId), locale),
        secondAxis: secondAxisOption && secondAxisName ? { name: secondAxisName, option: secondAxisOption } : null,
        seller: { id: row.seller.id, name: pickTranslation(row.seller.translations, locale)?.name ?? "" },
        available: row.isActive && variant !== undefined,
      },
    ];
  });
}

/** Paginated product cards for a category (including its subcategories). */
export function getProductsByCategory(
  locale: LocaleCode,
  categoryId: number,
  filters: ProductFilters = {},
  sort: ProductSort = "popular",
  page = 1,
  pageSize = DEFAULT_PAGE_SIZE,
): Promise<ProductList> {
  return listProducts(locale, { categoryId, filters, sort, page, pageSize });
}

/** Product cards whose translated name contains `query`. */
export function searchProducts(locale: LocaleCode, query: string, page = 1, pageSize = DEFAULT_PAGE_SIZE): Promise<ProductList> {
  return listProducts(locale, { query, page, pageSize });
}

/** Resolves a category id to its localized name and slug (used for locale-neutral links such as /c/{id}). */
export const getCategoryById = cache(async (locale: LocaleCode, id: number): Promise<Breadcrumb | null> => {
  const row = (await getCategoryIndex(locale)).byId.get(id);
  if (!row || !row.isActive) return null;
  const t = pickTranslation(row.translations, locale);
  return t ? { id: row.id, name: t.name, slug: t.slug } : null;
});

// ---------------------------------------------------------------------------
// Marketing content
// ---------------------------------------------------------------------------

export interface BannerDto {
  id: number;
  imageUrl: string;
  title: string;
  subtitle: string | null;
  linkUrl: string | null;
  /** ISO end of the schedule (null = open-ended): ISR pages drop an ended banner on the client. */
  endsAt: string | null;
}

/** Active banners for a slot, honouring the optional start/end dates (read live: schedules are minute-exact). */
export async function getBanners(locale: LocaleCode, position: "hero" | "strip" | "sidebar" = "hero"): Promise<BannerDto[]> {
  const now = new Date();
  const rows = await prisma.banner.findMany({
    where: {
      position,
      isActive: true,
      OR: [{ startsAt: null }, { startsAt: { lte: now } }],
      AND: [{ OR: [{ endsAt: null }, { endsAt: { gte: now } }] }],
    },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      linkUrl: true,
      endsAt: true,
      translations: { where: translationFilter(locale), select: { locale: true, imageUrl: true, title: true, subtitle: true } },
    },
  });
  return rows.flatMap((row) => {
    // A row created in the admin before its image was uploaded has imageUrl "": skip it
    // (the English row is used instead; without a usable English row the banner is not shown).
    const usable = row.translations.filter((tr) => tr.imageUrl.trim() !== "" && tr.title.trim() !== "");
    const t = pickTranslation(usable, locale);
    return t ? [{ id: row.id, imageUrl: t.imageUrl, title: t.title, subtitle: t.subtitle, linkUrl: row.linkUrl, endsAt: row.endsAt?.toISOString() ?? null }] : [];
  });
}

export interface PickupPointDto {
  id: number;
  name: string;
  address: string;
  hours: string;
  lat: number | null;
  lng: number | null;
}

export async function getPickupPoints(locale: LocaleCode): Promise<PickupPointDto[]> {
  const rows = await prisma.pickupPoint.findMany({
    where: { isActive: true },
    orderBy: { id: "asc" },
    select: { id: true, lat: true, lng: true, translations: { where: translationFilter(locale), select: { locale: true, name: true, address: true, hours: true } } },
  });
  return rows.flatMap((row) => {
    const t = pickTranslation(row.translations, locale);
    return t
      ? [{ id: row.id, name: t.name, address: t.address, hours: t.hours, lat: row.lat ? num(row.lat) : null, lng: row.lng ? num(row.lng) : null }]
      : [];
  });
}
