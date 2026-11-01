/**
 * Locale-aware catalog queries (server-side only).
 *
 * Every shopper-facing string lives in a *Translation table keyed by locale.
 * The helpers here fetch the requested locale plus the English fallback and
 * return plain DTOs (numbers instead of Prisma.Decimal) that are safe to pass
 * to client components.
 */
import { Prisma, type Locale } from "@prisma/client";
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
  /** All product images in display order (cards cycle through them on hover). */
  images: string[];
  inStock: boolean;
  /** First variant with stock (or the first variant); used by "add to cart" from a card. */
  defaultVariantId: number | null;
}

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
// Categories
// ---------------------------------------------------------------------------

type CategoryWithTranslations = Prisma.CategoryGetPayload<{ include: { translations: true } }>;

function toCategoryNode(row: CategoryWithTranslations, locale: LocaleCode): CategoryNode | null {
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

/** Active categories as a nested tree (root → children → grandchildren). */
export async function getCategoryTree(locale: LocaleCode): Promise<CategoryNode[]> {
  const rows = await prisma.category.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    include: { translations: { where: translationFilter(locale) } },
  });

  const nodes = new Map<number, CategoryNode>();
  for (const row of rows) {
    const node = toCategoryNode(row, locale);
    if (node) nodes.set(node.id, node);
  }
  const roots: CategoryNode[] = [];
  for (const node of nodes.values()) {
    if (node.parentId === null) {
      roots.push(node);
    } else {
      nodes.get(node.parentId)?.children.push(node);
    }
  }
  return roots;
}

/** Root → category breadcrumb trail (at most 3 levels). */
async function getCategoryPath(categoryId: number, locale: LocaleCode): Promise<Breadcrumb[]> {
  const trail: Breadcrumb[] = [];
  let currentId: number | null = categoryId;
  for (let depth = 0; currentId !== null && depth < 3; depth += 1) {
    const row: CategoryWithTranslations | null = await prisma.category.findUnique({
      where: { id: currentId },
      include: { translations: { where: translationFilter(locale) } },
    });
    if (!row) break;
    const t = pickTranslation(row.translations, locale);
    if (t) trail.unshift({ id: row.id, name: t.name, slug: t.slug });
    currentId = row.parentId;
  }
  return trail;
}

/** True when an ancestor of the category (starting at `parentId`) is hidden: the whole subtree is then hidden. */
async function hasInactiveAncestor(parentId: number | null): Promise<boolean> {
  let currentId = parentId;
  for (let depth = 0; currentId !== null && depth < 3; depth += 1) {
    const row: { parentId: number | null; isActive: boolean } | null = await prisma.category.findUnique({ where: { id: currentId }, select: { parentId: true, isActive: true } });
    if (!row) return false;
    if (!row.isActive) return true;
    currentId = row.parentId;
  }
  return false;
}

/**
 * Looks a category up by its slug in the given locale. English fallback (categories
 * created in the admin may not be translated yet): when no row of `locale` has the slug,
 * the ENGLISH row with that slug is used — a category without a row in `locale` renders
 * with its English texts; one that has a row in `locale` comes back with that localized
 * slug, and the page redirects to it (`slug` of the result ≠ the requested slug). A
 * category whose ancestor is hidden is hidden too (null).
 */
export async function getCategoryBySlug(locale: LocaleCode, slug: string): Promise<CategoryDetails | null> {
  const include = {
    category: {
      include: {
        translations: { where: translationFilter(locale) },
        children: {
          where: { isActive: true },
          orderBy: [{ sortOrder: "asc" as const }, { id: "asc" as const }],
          include: { translations: { where: translationFilter(locale) } },
        },
      },
    },
  };
  let translation = await prisma.categoryTranslation.findUnique({ where: { locale_slug: { locale: toDbLocale(locale), slug } }, include });
  if (!translation && locale !== DEFAULT_LOCALE) {
    translation = await prisma.categoryTranslation.findUnique({ where: { locale_slug: { locale: toDbLocale(DEFAULT_LOCALE), slug } }, include });
  }
  if (!translation || !translation.category.isActive) return null;
  if (await hasInactiveAncestor(translation.category.parentId)) return null;

  const { category } = translation;
  const t = pickTranslation(category.translations, locale) ?? translation;
  const [breadcrumbs, siblingRows] = await Promise.all([
    getCategoryPath(category.id, locale),
    category.parentId === null
      ? Promise.resolve([])
      : prisma.category.findMany({
          where: { parentId: category.parentId, isActive: true, id: { not: category.id } },
          orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
          include: { translations: { where: translationFilter(locale) } },
        }),
  ]);

  return {
    id: category.id,
    parentId: category.parentId,
    name: t.name,
    slug: t.slug,
    imageUrl: category.imageUrl,
    iconKey: category.iconKey,
    metaTitle: t.metaTitle,
    metaDescription: t.metaDescription,
    breadcrumbs,
    children: category.children
      .map((child) => toCategoryNode(child, locale))
      .filter((child): child is CategoryNode => child !== null),
    siblings: siblingRows.map((row) => toCategoryNode(row, locale)).filter((row): row is CategoryNode => row !== null),
  };
}

/**
 * Slug of one category per locale (hreflang): the locale's own row, otherwise the
 * English slug — getCategoryBySlug answers it there with the English texts — unless
 * another category uses that slug in the locale (then the locale is left out).
 */
export async function getCategorySlugs(categoryId: number): Promise<Partial<Record<LocaleCode, string>>> {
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

/**
 * The category itself plus every active descendant (used for listings). A parent cycle
 * in the data (prevented by the admin's tree lock, src/lib/admin/catalog.ts) is invalid
 * data: a category already collected is not walked again, so the walk always ends.
 */
async function getDescendantCategoryIds(categoryId: number): Promise<number[]> {
  const rows = await prisma.category.findMany({
    where: { isActive: true },
    select: { id: true, parentId: true },
  });
  const childrenOf = new Map<number | null, number[]>();
  for (const row of rows) {
    const list = childrenOf.get(row.parentId) ?? [];
    list.push(row.id);
    childrenOf.set(row.parentId, list);
  }
  const seen = new Set<number>([categoryId]);
  const queue = [categoryId];
  while (queue.length > 0) {
    const id = queue.shift() as number;
    for (const child of childrenOf.get(id) ?? []) {
      if (seen.has(child)) {
        console.warn(`[i18n-db] category parent cycle at ${child}: skipped`);
        continue;
      }
      seen.add(child);
      queue.push(child);
    }
  }
  return [...seen];
}

// ---------------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------------

const productCardInclude = (locale: LocaleCode) =>
  ({
    translations: { where: translationFilter(locale) },
    brand: { include: { translations: { where: translationFilter(locale) } } },
    images: { orderBy: { sortOrder: "asc" as const } },
    variants: { select: { id: true, stock: true }, orderBy: { id: "asc" as const } },
  }) satisfies Prisma.ProductInclude;

type ProductCardRow = Prisma.ProductGetPayload<{ include: ReturnType<typeof productCardInclude> }>;

function toProductCard(row: ProductCardRow, locale: LocaleCode): ProductCard | null {
  const t = pickTranslation(row.translations, locale);
  if (!t) return null;
  const brandTranslation = row.brand ? pickTranslation(row.brand.translations, locale) : undefined;
  const defaultVariant = row.variants.find((variant) => variant.stock > 0) ?? row.variants[0];
  return {
    id: row.id,
    sku: row.sku,
    slug: t.slug,
    name: t.name,
    categoryId: row.categoryId,
    brand:
      row.brand && brandTranslation
        ? { id: row.brand.id, name: brandTranslation.name, slug: row.brand.slug }
        : null,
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

function toVariantOption(
  value: Prisma.AttributeValueGetPayload<{ include: { translations: true } }> | null,
  locale: LocaleCode,
): VariantOption | null {
  if (!value) return null;
  const t = pickTranslation(value.translations, locale);
  return { id: value.id, key: value.key, label: t?.value ?? value.key, colorHex: value.colorHex };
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
 */
export async function getProductBySlug(locale: LocaleCode, slug: string): Promise<ProductDetails | null> {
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

  const row = await prisma.product.findFirst({
    where: { id: ref.productId, isActive: true },
    include: {
      translations: { where: translationFilter(locale) },
      brand: { include: { translations: { where: translationFilter(locale) } } },
      seller: { include: { translations: { where: translationFilter(locale) } } },
      images: {
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        include: { translations: { where: { locale: dbLocale }, select: { altText: true } } },
      },
      variants: {
        orderBy: { id: "asc" },
        include: {
          colorValue: { include: { translations: { where: translationFilter(locale) } } },
          sizeValue: { include: { translations: { where: translationFilter(locale) } } },
          images: { orderBy: { sortOrder: "asc" } },
        },
      },
      attributes: {
        include: {
          attribute: { include: { translations: { where: translationFilter(locale) } } },
          value: { include: { translations: { where: translationFilter(locale) } } },
        },
      },
    },
  });
  if (!row) return null;

  const t = pickTranslation(row.translations, locale);
  if (!t) return null;
  const card = toProductCard(
    { ...row, variants: row.variants.map((v) => ({ id: v.id, stock: v.stock })) },
    locale,
  );
  if (!card) return null;

  const sellerTranslation = pickTranslation(row.seller.translations, locale);
  const breadcrumbs = await getCategoryPath(row.categoryId, locale);
  const category = breadcrumbs[breadcrumbs.length - 1] ?? { id: row.categoryId, name: "", slug: "" };

  // Group specs by attribute, keeping the attribute's sort order.
  const groups = new Map<number, ProductAttributeDto & { sortOrder: number }>();
  for (const pa of row.attributes) {
    const attributeTranslation = pickTranslation(pa.attribute.translations, locale);
    const option = toVariantOption(pa.value, locale);
    if (!option) continue;
    const group = groups.get(pa.attributeId) ?? {
      attributeId: pa.attributeId,
      key: pa.attribute.key,
      name: attributeTranslation?.name ?? pa.attribute.key,
      sortOrder: pa.attribute.sortOrder,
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
      color: toVariantOption(variant.colorValue, locale),
      size: toVariantOption(variant.sizeValue, locale),
      images: variant.images.map((image) => image.url),
    })),
    attributes,
  };
}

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

async function scopeWhere(scope: CatalogScope): Promise<Prisma.ProductWhereInput> {
  const where: Prisma.ProductWhereInput = { isActive: true };
  if (scope.categoryId !== undefined) where.categoryId = { in: await getDescendantCategoryIds(scope.categoryId) };
  if (scope.brandId !== undefined) where.brandId = scope.brandId;
  if (scope.sellerId !== undefined) where.sellerId = scope.sellerId;
  if (scope.ids !== undefined) where.id = { in: scope.ids };
  return where;
}

async function filtersWhere(filters: ProductFilters): Promise<Prisma.ProductWhereInput> {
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
    const values = await prisma.attributeValue.findMany({
      where: { id: { in: filters.attributeValueIds } },
      select: { id: true, attributeId: true },
    });
    const byAttribute = new Map<number, number[]>();
    for (const value of values) {
      const list = byAttribute.get(value.attributeId) ?? [];
      list.push(value.id);
      byAttribute.set(value.attributeId, list);
    }
    where.AND = [...byAttribute.values()].map((ids) => ({ attributes: { some: { valueId: { in: ids } } } }));
  }
  return where;
}

/**
 * Paginated product cards across the catalog, optionally limited to a category
 * (including its subcategories), a brand, a search query or explicit ids.
 * `filters.attributeValueIds` are OR-ed within an attribute and AND-ed across attributes.
 * Sort "relevance" keeps the order of `ids` (search ranking) and falls back to "popular".
 */
export async function listProducts(locale: LocaleCode, options: ProductListOptions = {}): Promise<ProductList> {
  const { categoryId, brandId, sellerId, query, filters = {}, page = 1, pageSize = DEFAULT_PAGE_SIZE } = options;
  const safePage = Math.max(1, Math.floor(page));
  const safePageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(pageSize)));

  let ids = options.ids;
  const trimmedQuery = query?.trim();
  if (ids === undefined && trimmedQuery) ids = await searchProductIds(locale, trimmedQuery);

  const sort: ProductSort = options.sort === "relevance" && ids === undefined ? "popular" : (options.sort ?? "popular");
  const where: Prisma.ProductWhereInput = {
    AND: [await scopeWhere({ categoryId, brandId, sellerId, ids }), await filtersWhere(filters)],
  };

  const finish = (rows: ProductCardRow[], total: number): ProductList => ({
    items: rows.map((row) => toProductCard(row, locale)).filter((card): card is ProductCard => card !== null),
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
    const rows = await prisma.product.findMany({ where: { id: { in: pageIds } }, include: productCardInclude(locale) });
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
      include: productCardInclude(locale),
    }),
  ]);
  return finish(rows, total);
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

/**
 * Ranked product ids for a free-text query in the given locale (English rows
 * are searched too, so Latin brand/type names work in every locale):
 * FULLTEXT MATCH … AGAINST in BOOLEAN MODE for queries with a token ≥ 3 chars
 * (except bn / zh-CN), otherwise accent- and case-insensitive LIKE; plus
 * products whose brand or category name matches.
 */
export async function searchProductIds(locale: LocaleCode, query: string, limit = SEARCH_LIMIT): Promise<number[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const locales = [...new Set([toDbLocale(locale), toDbLocale(DEFAULT_LOCALE)])];
  const scores = new Map<number, number>();
  const bump = (id: number, score: number) => scores.set(id, (scores.get(id) ?? 0) + score);

  const expression = LIKE_ONLY_LOCALES.has(locale) ? null : booleanQuery(trimmed);
  if (expression) {
    const rows = await prisma.$queryRaw<{ id: number; score: number }[]>`
      SELECT pt.productId AS id,
             MAX(MATCH(pt.name, pt.shortDescription) AGAINST (${expression} IN BOOLEAN MODE)) AS score
      FROM ProductTranslation pt
      JOIN Product p ON p.id = pt.productId
      WHERE p.isActive = 1
        AND pt.locale IN (${Prisma.join(locales)})
        AND MATCH(pt.name, pt.shortDescription) AGAINST (${expression} IN BOOLEAN MODE)
      GROUP BY pt.productId
      ORDER BY score DESC
      LIMIT ${limit}`;
    for (const row of rows) bump(row.id, 10 + Number(row.score));
  } else {
    const rows = await prisma.productTranslation.findMany({
      where: {
        locale: { in: locales },
        product: { isActive: true },
        OR: [{ name: { contains: trimmed } }, { shortDescription: { contains: trimmed } }],
      },
      select: { productId: true, name: true },
      take: limit,
    });
    for (const row of rows) bump(row.productId, row.name.toLowerCase().includes(trimmed.toLowerCase()) ? 10 : 5);
  }

  // Brand and category name matches (lower weight than a direct hit).
  const [brands, categories] = await Promise.all([
    prisma.brandTranslation.findMany({ where: { locale: { in: locales }, name: { contains: trimmed } }, select: { brandId: true } }),
    prisma.categoryTranslation.findMany({ where: { locale: { in: locales }, name: { contains: trimmed } }, select: { categoryId: true } }),
  ]);
  if (brands.length > 0) {
    const rows = await prisma.product.findMany({
      where: { isActive: true, brandId: { in: brands.map((b) => b.brandId) } },
      select: { id: true },
      take: limit,
    });
    for (const row of rows) bump(row.id, 4);
  }
  if (categories.length > 0) {
    const categoryIds = new Set<number>();
    for (const c of categories) for (const id of await getDescendantCategoryIds(c.categoryId)) categoryIds.add(id);
    const rows = await prisma.product.findMany({
      where: { isActive: true, categoryId: { in: [...categoryIds] } },
      select: { id: true },
      orderBy: { soldCount: "desc" },
      take: limit,
    });
    for (const row of rows) bump(row.id, 2);
  }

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
    ? await prisma.product.findMany({ where: { id: { in: topIds } }, include: productCardInclude(locale) })
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const products = topIds
    .map((id) => byId.get(id))
    .filter((row): row is ProductCardRow => row !== undefined)
    .map((row) => toProductCard(row, locale))
    .filter((card): card is ProductCard => card !== null)
    .map((card) => ({
      id: card.id,
      slug: card.slug,
      name: card.name,
      brandName: card.brand?.name ?? null,
      imageUrl: card.imageUrl,
      price: card.price,
    }));
  return {
    products,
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

/** Filter options with counts, computed from every active product in the scope (not from the applied filters). */
export async function getCatalogFacets(locale: LocaleCode, scope: CatalogScope): Promise<CatalogFacets> {
  const where = await scopeWhere(scope);
  const [total, priceAgg, brandGroups, valueGroups, tomorrow, upTo3, rating4, discount, inStock] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.aggregate({ where, _min: { salePrice: true }, _max: { salePrice: true } }),
    prisma.product.groupBy({ by: ["brandId"], where: { ...where, brandId: { not: null } }, _count: { _all: true } }),
    prisma.productAttribute.groupBy({
      by: ["valueId"],
      where: { product: where, attribute: { key: { in: FACET_ATTRIBUTE_KEYS } } },
      _count: { _all: true },
    }),
    prisma.product.count({ where: { ...where, deliveryDays: { lte: 1 } } }),
    prisma.product.count({ where: { ...where, deliveryDays: { lte: 3 } } }),
    prisma.product.count({ where: { ...where, rating: { gte: 4 } } }),
    prisma.product.count({ where: { ...where, discountPercent: { gt: 0 } } }),
    prisma.product.count({ where: { ...where, variants: { some: { stock: { gt: 0 } } } } }),
  ]);

  const brandIds = brandGroups.map((g) => g.brandId).filter((id): id is number => id !== null);
  const brandRows = brandIds.length
    ? await prisma.brand.findMany({ where: { id: { in: brandIds } }, include: { translations: { where: translationFilter(locale) } } })
    : [];
  const brandCount = new Map(brandGroups.map((g) => [g.brandId, g._count._all]));
  const brands: FacetOption[] = brandRows
    .map((brand) => ({
      id: brand.id,
      key: brand.slug,
      label: pickTranslation(brand.translations, locale)?.name ?? brand.slug,
      count: brandCount.get(brand.id) ?? 0,
      colorHex: null,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, locale));

  const valueIds = valueGroups.map((g) => g.valueId);
  const valueRows = valueIds.length
    ? await prisma.attributeValue.findMany({
        where: { id: { in: valueIds } },
        include: {
          translations: { where: translationFilter(locale) },
          attribute: { include: { translations: { where: translationFilter(locale) } } },
        },
        orderBy: [{ attribute: { sortOrder: "asc" } }, { sortOrder: "asc" }],
      })
    : [];
  const valueCount = new Map(valueGroups.map((g) => [g.valueId, g._count._all]));
  const attributes = new Map<number, FacetAttribute>();
  for (const value of valueRows) {
    const group = attributes.get(value.attributeId) ?? {
      attributeId: value.attributeId,
      key: value.attribute.key,
      name: pickTranslation(value.attribute.translations, locale)?.name ?? value.attribute.key,
      options: [],
    };
    group.options.push({
      id: value.id,
      key: value.key,
      label: pickTranslation(value.translations, locale)?.value ?? value.key,
      count: valueCount.get(value.id) ?? 0,
      colorHex: value.colorHex,
    });
    attributes.set(value.attributeId, group);
  }

  return {
    total,
    price:
      priceAgg._min.salePrice !== null && priceAgg._max.salePrice !== null
        ? { min: Math.floor(num(priceAgg._min.salePrice)), max: Math.ceil(num(priceAgg._max.salePrice)) }
        : null,
    brands,
    attributes: [...attributes.values()],
    delivery: { tomorrow, upTo3 },
    rating4,
    discount,
    inStock,
  };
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

export async function getBrandBySlug(locale: LocaleCode, slug: string): Promise<BrandDetails | null> {
  const row = await prisma.brand.findUnique({ where: { slug }, include: { translations: { where: translationFilter(locale) } } });
  if (!row) return null;
  const t = pickTranslation(row.translations, locale);
  if (!t) return null;
  return { id: row.id, slug: row.slug, name: t.name, description: t.description, logoUrl: row.logoUrl };
}

// ---------------------------------------------------------------------------
// Product page helpers: slugs, similar products, batches
// ---------------------------------------------------------------------------

/**
 * Slug of one product per locale (hreflang alternates, `/p/{id}` redirects): the
 * locale's own row, otherwise the English slug — `getProductBySlug` answers it there with
 * the English text — unless another product uses that slug in the locale (its own row
 * wins the lookup, so the URL would show the other product): then the locale is left out
 * (like getCategorySlugs). Returns {} for a missing product, and for an inactive one
 * when `activeOnly` is set.
 */
export async function getProductSlugs(productId: number, options: { activeOnly?: boolean } = {}): Promise<Partial<Record<LocaleCode, string>>> {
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
}

/** Other popular products from the same (leaf) category. */
export async function getSimilarProducts(locale: LocaleCode, productId: number, categoryId: number, limit = 12): Promise<ProductCard[]> {
  const orderBy: Prisma.ProductOrderByWithRelationInput[] = [{ soldCount: "desc" }, { id: "asc" }];
  const sameLeaf = await prisma.product.findMany({
    where: { isActive: true, categoryId, id: { not: productId } },
    orderBy,
    take: limit,
    include: productCardInclude(locale),
  });
  let rows = sameLeaf;
  // Leaves hold only a few products, so top up from sibling leaves under the same parent.
  if (rows.length < limit) {
    const leaf = await prisma.category.findUnique({ where: { id: categoryId }, select: { parentId: true } });
    if (leaf?.parentId) {
      const siblings = await prisma.category.findMany({ where: { parentId: leaf.parentId, isActive: true, id: { not: categoryId } }, select: { id: true } });
      if (siblings.length > 0) {
        const extra = await prisma.product.findMany({
          where: { isActive: true, categoryId: { in: siblings.map((sibling) => sibling.id) }, id: { not: productId } },
          orderBy,
          take: limit - rows.length,
          include: productCardInclude(locale),
        });
        rows = [...rows, ...extra];
      }
    }
  }
  return rows.map((row) => toProductCard(row, locale)).filter((card): card is ProductCard => card !== null);
}

/** Product cards for explicit ids, in the given order (favorites, recently viewed). */
export async function getProductsByIds(locale: LocaleCode, ids: number[]): Promise<ProductCard[]> {
  if (ids.length === 0) return [];
  const rows = await prisma.product.findMany({ where: { id: { in: ids }, isActive: true }, include: productCardInclude(locale) });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids
    .map((id) => byId.get(id))
    .filter((row): row is ProductCardRow => row !== undefined)
    .map((row) => toProductCard(row, locale))
    .filter((card): card is ProductCard => card !== null);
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

export async function getSellerById(locale: LocaleCode, id: number): Promise<SellerDetails | null> {
  const row = await prisma.seller.findUnique({ where: { id }, include: { translations: { where: translationFilter(locale) } } });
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

export async function getReviewSummary(productId: number): Promise<ReviewSummary> {
  const [groups, withPhotos, agg] = await Promise.all([
    prisma.review.groupBy({ by: ["rating"], where: { productId, isApproved: true }, _count: { _all: true } }),
    prisma.review.count({ where: { productId, isApproved: true, photos: { not: Prisma.DbNull } } }),
    prisma.review.aggregate({ where: { productId, isApproved: true }, _avg: { rating: true }, _count: { _all: true } }),
  ]);
  const distribution = [0, 0, 0, 0, 0];
  for (const group of groups) {
    if (group.rating >= 1 && group.rating <= 5) distribution[group.rating - 1] = group._count._all;
  }
  return {
    average: Math.round((agg._avg.rating ?? 0) * 10) / 10,
    total: agg._count._all,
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
      include: { user: { select: { name: true } } },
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
    include: {
      user: { select: { name: true } },
      answers: { orderBy: { createdAt: "asc" }, include: { user: { select: { name: true } } } },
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

/** Resolves cart entries to current product/variant data in the given locale. */
export async function getCartLines(locale: LocaleCode, items: CartLineRequest[]): Promise<CartLineDto[]> {
  const productIds = [...new Set(items.map((item) => item.productId))];
  if (productIds.length === 0) return [];
  const rows = await prisma.product.findMany({
    where: { id: { in: productIds } },
    include: {
      translations: { where: translationFilter(locale) },
      brand: { include: { translations: { where: translationFilter(locale) } } },
      seller: { include: { translations: { where: translationFilter(locale) } } },
      images: { orderBy: { sortOrder: "asc" }, take: 1 },
      variants: {
        orderBy: { id: "asc" },
        include: {
          colorValue: { include: { translations: { where: translationFilter(locale) } } },
          sizeValue: {
            include: {
              translations: { where: translationFilter(locale) },
              attribute: { include: { translations: { where: translationFilter(locale) } } },
            },
          },
          images: { orderBy: { sortOrder: "asc" }, take: 1 },
        },
      },
    },
  });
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
    const secondAxisName = variant?.sizeValue ? pickTranslation(variant.sizeValue.attribute.translations, locale)?.name : undefined;
    const secondAxisOption = variant ? toVariantOption(variant.sizeValue, locale) : null;
    const salePrice = num(row.salePrice);
    const variantPrice = variant ? num(variant.price) : salePrice;
    return [
      {
        productId: row.id,
        variantId: item.variantId,
        name: t.name,
        slug: t.slug,
        imageUrl: variant?.images[0]?.url ?? row.images[0]?.url ?? null,
        brandName: row.brand ? (pickTranslation(row.brand.translations, locale)?.name ?? null) : null,
        price: variantPrice,
        // Keep the product's discount ratio for the strike-through price of a variant.
        basePrice: salePrice > 0 ? Math.round((num(row.basePrice) * variantPrice) / salePrice * 100) / 100 : variantPrice,
        discountPercent: row.discountPercent,
        stock: variant?.stock ?? 0,
        color: variant ? toVariantOption(variant.colorValue, locale) : null,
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
export async function getCategoryById(locale: LocaleCode, id: number): Promise<Breadcrumb | null> {
  const row = await prisma.category.findFirst({
    where: { id, isActive: true },
    include: { translations: { where: translationFilter(locale) } },
  });
  if (!row) return null;
  const t = pickTranslation(row.translations, locale);
  return t ? { id: row.id, name: t.name, slug: t.slug } : null;
}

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

/** Active banners for a slot, honouring the optional start/end dates. */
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
    include: { translations: { where: translationFilter(locale) } },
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
    include: { translations: { where: translationFilter(locale) } },
  });
  return rows.flatMap((row) => {
    const t = pickTranslation(row.translations, locale);
    return t
      ? [{ id: row.id, name: t.name, address: t.address, hours: t.hours, lat: row.lat ? num(row.lat) : null, lng: row.lng ? num(row.lng) : null }]
      : [];
  });
}
