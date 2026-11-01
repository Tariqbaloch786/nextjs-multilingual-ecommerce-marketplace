/**
 * Admin products (SERVER ONLY — imports Prisma). Every function takes the StaffUser and
 * applies the seller scope itself (productScope / assertProductAccess): a SELLER only
 * ever reads or writes products of their own seller; admins see everything.
 *
 *   listAdminProducts(user, locale, params)       products table (filters, search, sort, paging)
 *   getProductEditorData(user, locale, id)        editor values + concurrency tokens (null = missing / out of scope)
 *   newProductEditorData(user)                    defaults for /admin/products/new
 *   getProductEditorOptions(user, locale)         selects: categories, brands, sellers, attributes
 *   saveProductAs(user, input)                    main + pricing + variants + specs + translations in ONE transaction
 *   setProductsActiveAs / deleteProductsAs        list actions (delete refused for ordered or banner-linked products,
 *                                                 and for a seller's products with reviews / questions)
 *   addProductImageAs / removeProductImageAs / reorderProductImagesAs / saveProductImageAltAs
 *
 * The "use server" wrappers live in src/actions/admin/products.ts; these functions trust
 * their `user` argument and must never be exported from a "use server" file.
 *
 * Audit (src/lib/admin/audit.ts), written in the write's transaction: product.create /
 * product.update (changed main fields + variants by SKU + specs + translations by locale),
 * product.activate / product.deactivate, product.delete, product.imageAdd / imageRemove /
 * imageReorder (entity product) and productImage.update (alt texts, entity productImage).
 *
 * Concurrency (saveProductAs): the product row is updated with a condition on the
 * `updatedAt` the editor loaded (another save in between → `conflict`); variants and specs
 * carry fingerprints taken at load time (a CSV import or another editor in between →
 * `conflict`); variant stock is written only when the person changed it (orders decrement
 * stock while the editor is open); translations are merged three-way per locale against
 * the fingerprint the editor last saw (an edit on the Translations page is kept when the
 * editor did not touch that locale, and is a `conflict` when both changed it). The
 * category leaf rule is re-checked inside the transaction under the category lock
 * (lockCategoriesForProducts in src/lib/admin/catalog.ts).
 */
import { Prisma, type Locale } from "@prisma/client";
import { formError } from "@/components/admin/form/schema";
import type { CategoryTreeNode } from "@/components/admin/ui/tree-utils";
import type {
  AdminProductList,
  AdminProductRow,
  ProductEditorData,
  ProductEditorImage,
  ProductEditorOptions,
  SavedTranslationState,
  SpecAttributeOption,
  ValueOption,
} from "@/components/admin/products/editor-types";
import {
  emptyTranslation,
  emptyTranslations,
  fingerprint,
  isEmptyTranslation,
  MAX_PRODUCT_IMAGES,
  MULTI_VALUE_SPEC_KEYS,
  normalizeTranslation,
  productError,
  resolvePricing,
  sameTranslation,
  translationHash,
  type ProductConcurrency,
  type ProductFormInput,
  type ProductFormValues,
  type ProductTranslationValues,
  type SecondAxis,
} from "@/components/admin/products/product-schema";
import type { PRODUCTS_TABLE } from "@/components/admin/products/table-config";
import { DEFAULT_LOCALE, getLocaleConfig, LOCALE_CODES, type LocaleCode } from "@/config/site";
import {
  AdminAccessError,
  assertProductAccess,
  assertProductsAccess,
  isAdmin,
  productScope,
  type AdminActionFailure,
  type AdminFieldErrors,
  type StaffUser,
} from "@/lib/admin/access";
import { changedFields, compactText, isEmptyDiff, keyedDiff, writeAdminLog, writeAdminLogs, type AdminLogEntry, type KeyedDiff } from "@/lib/admin/audit";
import { bannerLinkCounts, isTransactionDeadlock, lockCategoriesForProducts } from "@/lib/admin/catalog";
import { getAdminCategoryIndex, getAdminCategoryTree, type AdminCategoryInfo } from "@/lib/admin/category-tree";
import { syncVariantFacets, VARIANT_AXIS_ATTRIBUTE_KEYS } from "@/lib/admin/product-facets";
import { resolvePage, type TableParams } from "@/lib/admin/table-params";
import { ensureUniqueSlug } from "@/lib/admin/translations";
import { fromDbLocale, pickTranslation, toDbLocale, translationFilter } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import { getStoreSettings } from "@/lib/settings";
import { deleteEntityUploads, deleteUploadedImage } from "@/lib/storage";
import { uploadImageAs } from "@/lib/storage/upload-image";

type Db = Prisma.TransactionClient;

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
const AXIS_KEYS: ReadonlySet<string> = new Set(VARIANT_AXIS_ATTRIBUTE_KEYS);

const num = (value: Prisma.Decimal | number): number => (typeof value === "number" ? value : value.toNumber());
const cents = (value: Prisma.Decimal | number): number => Math.round(num(value) * 100);

/** Escapes LIKE wildcards (Prisma passes `contains` values through unescaped). */
const likeValue = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

const isKnownError = (error: unknown, code: string): error is Prisma.PrismaClientKnownRequestError =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

function subtreeIds(index: Map<number, AdminCategoryInfo>, rootId: number): number[] {
  const children = new Map<number, number[]>();
  for (const info of index.values()) {
    if (info.parentId === null) continue;
    const list = children.get(info.parentId) ?? [];
    list.push(info.id);
    children.set(info.parentId, list);
  }
  const result: number[] = [];
  const queue = [rootId];
  while (queue.length > 0) {
    const id = queue.shift() as number;
    if (result.includes(id)) continue;
    result.push(id);
    queue.push(...(children.get(id) ?? []));
  }
  return result;
}

const INT_MAX = 2_147_483_647;

/** Prisma `where` of the products table for the user (scope + search + filters). */
export function productListWhere(
  user: StaffUser,
  locale: LocaleCode,
  params: Pick<TableParams<typeof PRODUCTS_TABLE>, "q" | "filters">,
  context: { categoryIndex: Map<number, AdminCategoryInfo>; lowStockThreshold: number },
): Prisma.ProductWhereInput {
  const and: Prisma.ProductWhereInput[] = [productScope(user)];
  const q = params.q;
  if (q) {
    const like = likeValue(q);
    const or: Prisma.ProductWhereInput[] = [
      { sku: { contains: like } },
      { variants: { some: { sku: { contains: like } } } },
      { translations: { some: { locale: { in: [...new Set([toDbLocale(locale), toDbLocale(DEFAULT_LOCALE)])] }, name: { contains: like } } } },
    ];
    const idMatch = /^#?(\d{1,10})$/.exec(q);
    if (idMatch && Number(idMatch[1]) <= INT_MAX) or.push({ id: Number(idMatch[1]) });
    and.push({ OR: or });
  }
  const { filters } = params;
  if (filters.category !== null) {
    and.push({ categoryId: { in: context.categoryIndex.has(filters.category) ? subtreeIds(context.categoryIndex, filters.category) : [] } });
  }
  if (filters.brand.length > 0) and.push({ brandId: { in: filters.brand } });
  if (isAdmin(user) && filters.seller.length > 0) and.push({ sellerId: { in: filters.seller } });
  if (filters.status) and.push({ isActive: filters.status === "active" });
  if (filters.lowStock === true) and.push({ variants: { some: { stock: { lt: context.lowStockThreshold } } } });
  if (filters.lowStock === false) and.push({ variants: { none: { stock: { lt: context.lowStockThreshold } } } });
  return { AND: and };
}

async function sortedIdsRaw(
  ids: number[],
  sort: "name" | "stock",
  desc: boolean,
  locale: LocaleCode,
  skip: number,
  take: number,
): Promise<number[]> {
  if (ids.length === 0) return [];
  const direction = Prisma.raw(desc ? "DESC" : "ASC");
  const rows =
    sort === "name"
      ? await prisma.$queryRaw<{ id: number }[]>`
          SELECT p.id FROM Product p
          LEFT JOIN ProductTranslation t ON t.productId = p.id AND t.locale = ${toDbLocale(locale)}
          LEFT JOIN ProductTranslation e ON e.productId = p.id AND e.locale = 'en'
          WHERE p.id IN (${Prisma.join(ids)})
          ORDER BY COALESCE(t.name, e.name, p.sku) ${direction}, p.id ASC
          LIMIT ${take} OFFSET ${skip}`
      : await prisma.$queryRaw<{ id: number }[]>`
          SELECT p.id FROM Product p
          LEFT JOIN (SELECT productId, SUM(stock) AS total FROM ProductVariant GROUP BY productId) v ON v.productId = p.id
          WHERE p.id IN (${Prisma.join(ids)})
          ORDER BY COALESCE(v.total, 0) ${direction}, p.id ASC
          LIMIT ${take} OFFSET ${skip}`;
  return rows.map((row) => Number(row.id));
}

/** One page of the products table (seller-scoped). */
export async function listAdminProducts(user: StaffUser, locale: LocaleCode, params: TableParams<typeof PRODUCTS_TABLE>): Promise<AdminProductList> {
  const [settings, categoryIndex] = await Promise.all([getStoreSettings(), getAdminCategoryIndex(locale)]);
  const where = productListWhere(user, locale, params, { categoryIndex, lowStockThreshold: settings.lowStockThreshold });
  const total = await prisma.product.count({ where });
  const { page, pageCount, skip, take } = resolvePage(params, total);
  const { id: sortId, desc } = params.sort;
  const dir = desc ? "desc" : "asc";

  let ids: number[];
  if (sortId === "name" || sortId === "stock") {
    const all = await prisma.product.findMany({ where, select: { id: true } });
    ids = await sortedIdsRaw(
      all.map((row) => row.id),
      sortId,
      desc,
      locale,
      skip,
      take,
    );
  } else {
    const orderBy: Prisma.ProductOrderByWithRelationInput[] =
      sortId === "price"
        ? [{ salePrice: dir }, { id: "asc" }]
        : sortId === "sold"
          ? [{ soldCount: dir }, { id: "asc" }]
          : sortId === "rating"
            ? [{ rating: dir }, { reviewsCount: dir }, { id: "asc" }]
            : [{ createdAt: dir }, { id: dir }];
    ids = (await prisma.product.findMany({ where, orderBy, skip, take, select: { id: true } })).map((row) => row.id);
  }

  const rows = ids.length
    ? await prisma.product.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          sku: true,
          categoryId: true,
          salePrice: true,
          basePrice: true,
          discountPercent: true,
          isActive: true,
          rating: true,
          reviewsCount: true,
          soldCount: true,
          createdAt: true,
          translations: { where: translationFilter(locale), select: { locale: true, name: true } },
          brand: { select: { slug: true, translations: { where: translationFilter(locale), select: { locale: true, name: true } } } },
          seller: { select: { id: true, translations: { where: translationFilter(locale), select: { locale: true, name: true } } } },
          images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true, thumbUrl: true } },
          variants: { select: { stock: true, price: true } },
          _count: { select: { orderItems: true } },
        },
      })
    : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const showSeller = isAdmin(user);
  const list: AdminProductRow[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) continue;
    const name = pickTranslation(row.translations, locale);
    const stocks = row.variants.map((variant) => variant.stock);
    const prices = row.variants.map((variant) => num(variant.price));
    const image = row.images[0];
    list.push({
      id: row.id,
      sku: row.sku,
      name: name?.name ?? null,
      nameLocale: name ? fromDbLocale(name.locale) : null,
      thumbUrl: image ? (image.thumbUrl ?? image.url) : null,
      brandName: row.brand ? (pickTranslation(row.brand.translations, locale)?.name ?? row.brand.slug) : null,
      categoryPath: categoryIndex.get(row.categoryId)?.path ?? [],
      sellerName: showSeller ? (pickTranslation(row.seller.translations, locale)?.name ?? `#${row.seller.id}`) : null,
      price: num(row.salePrice),
      basePrice: num(row.basePrice),
      discountPercent: row.discountPercent,
      variantPriceMin: prices.length ? Math.min(...prices) : null,
      variantPriceMax: prices.length ? Math.max(...prices) : null,
      stock: stocks.reduce((sum, value) => sum + value, 0),
      minVariantStock: stocks.length ? Math.min(...stocks) : null,
      variantCount: stocks.length,
      isActive: row.isActive,
      rating: num(row.rating),
      reviewsCount: row.reviewsCount,
      soldCount: row.soldCount,
      createdAt: row.createdAt.toISOString(),
      ordered: row._count.orderItems > 0,
    });
  }
  return { rows: list, total, page, pageSize: params.pageSize, pageCount, lowStockThreshold: settings.lowStockThreshold };
}

/** Filter choices of the table: brands (all) and sellers (admins only), named in the admin locale. */
export async function getProductListFilterOptions(
  user: StaffUser,
  locale: LocaleCode,
): Promise<{ brands: { id: number; name: string }[]; sellers: { id: number; name: string }[] | null; categories: { id: number; label: string }[] }> {
  const [brands, sellers, index] = await Promise.all([
    prisma.brand.findMany({ select: { id: true, slug: true, translations: { where: translationFilter(locale), select: { locale: true, name: true } } } }),
    isAdmin(user) ? prisma.seller.findMany({ select: { id: true, translations: { where: translationFilter(locale), select: { locale: true, name: true } } } }) : null,
    getAdminCategoryIndex(locale),
  ]);
  const collator = new Intl.Collator(locale);
  const tree = await getAdminCategoryTree(locale);
  const categories: { id: number; label: string }[] = [];
  const walk = (nodes: readonly CategoryTreeNode[]) => {
    for (const node of nodes) {
      categories.push({ id: node.id, label: (index.get(node.id)?.path ?? [node.name]).join(" › ") });
      if (node.children) walk(node.children);
    }
  };
  walk(tree);
  return {
    brands: brands
      .map((brand) => ({ id: brand.id, name: pickTranslation(brand.translations, locale)?.name ?? brand.slug }))
      .sort((a, b) => collator.compare(a.name, b.name)),
    sellers: sellers
      ? sellers.map((seller) => ({ id: seller.id, name: pickTranslation(seller.translations, locale)?.name ?? `#${seller.id}` })).sort((a, b) => collator.compare(a.name, b.name))
      : null,
    categories,
  };
}

// ---------------------------------------------------------------------------
// Editor data
// ---------------------------------------------------------------------------

type VariantVersionRow = { id: number; sku: string; price: Prisma.Decimal; colorValueId: number | null; sizeValueId: number | null };

/** Fingerprint of the variants (stock left out: orders change it while the editor is open). */
function variantsVersionOf(rows: readonly VariantVersionRow[]): string {
  return fingerprint([...rows].sort((a, b) => a.id - b.id).map((row) => [row.id, row.sku, cents(row.price), row.colorValueId, row.sizeValueId]));
}

/** Fingerprint of the non-axis spec rows. */
function specsVersionOf(rows: readonly { attributeId: number; valueId: number }[]): string {
  return fingerprint(rows.map((row) => `${row.attributeId}:${row.valueId}`).sort());
}

type TranslationRow = {
  locale: Locale;
  name: string;
  slug: string;
  description: string;
  shortDescription: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
};

function rowValues(row: TranslationRow): ProductTranslationValues {
  return normalizeTranslation({
    name: row.name,
    slug: row.slug,
    shortDescription: row.shortDescription,
    description: row.description,
    metaTitle: row.metaTitle,
    metaDescription: row.metaDescription,
  });
}

function emptySaved(): Record<LocaleCode, SavedTranslationState> {
  const saved = {} as Record<LocaleCode, SavedTranslationState>;
  for (const locale of LOCALE_CODES) saved[locale] = { exists: false, needsReview: false, hash: null, slug: null };
  return saved;
}

function baselineOf(saved: Record<LocaleCode, SavedTranslationState>): Record<LocaleCode, string | null> {
  const baseline = {} as Record<LocaleCode, string | null>;
  for (const locale of LOCALE_CODES) baseline[locale] = saved[locale].hash;
  return baseline;
}

/** Defaults for a new product (sellers are fixed to their own shop). */
export function newProductEditorData(user: StaffUser): ProductEditorData {
  const saved = emptySaved();
  return {
    id: null,
    values: {
      categoryId: null as unknown as number,
      brandId: null,
      sellerId: isAdmin(user) ? null : user.sellerId,
      sku: "",
      isActive: true,
      deliveryDays: 3,
      basePrice: null as unknown as number,
      priceMode: "percent",
      salePrice: null,
      discountPercent: null,
      secondAxis: "none",
      variants: [{ id: null, key: "new-1", sku: "", colorValueId: null, optionValueId: null, price: null as unknown as number, stock: 0, originalStock: null }],
      specs: [],
      translations: emptyTranslations(),
    },
    saved,
    concurrency: { updatedAt: null, variantsVersion: null, specsVersion: null, baseline: baselineOf(saved) },
    images: [],
    summary: null,
  };
}

/** Editor data of one product, or null when it does not exist or is outside the user's scope. */
export async function getProductEditorData(user: StaffUser, locale: LocaleCode, id: number): Promise<ProductEditorData | null> {
  if (!Number.isSafeInteger(id) || id <= 0 || id > INT_MAX) return null;
  const product = await prisma.product.findFirst({
    where: { AND: [{ id }, productScope(user)] },
    include: {
      translations: true,
      images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], include: { translations: { select: { locale: true, altText: true } } } },
      variants: {
        orderBy: { id: "asc" },
        include: { sizeValue: { select: { attribute: { select: { key: true } } } }, _count: { select: { images: true } } },
      },
      attributes: { include: { attribute: { select: { key: true, sortOrder: true } } } },
      _count: { select: { orderItems: true } },
    },
  });
  if (!product) return null;

  const translations = emptyTranslations();
  const saved = emptySaved();
  for (const row of product.translations) {
    const code = fromDbLocale(row.locale);
    const values = rowValues(row);
    translations[code] = values;
    saved[code] = { exists: true, needsReview: row.needsReview, hash: translationHash(values), slug: values.slug };
  }

  const axisKey = product.variants.find((variant) => variant.sizeValue)?.sizeValue?.attribute.key;
  const secondAxis: SecondAxis = axisKey === "size" || axisKey === "storage" ? axisKey : "none";

  const specRows = product.attributes.filter((row) => !AXIS_KEYS.has(row.attribute.key));
  const specGroups = new Map<number, { sortOrder: number; valueIds: number[] }>();
  for (const row of specRows) {
    const group = specGroups.get(row.attributeId) ?? { sortOrder: row.attribute.sortOrder, valueIds: [] };
    group.valueIds.push(row.valueId);
    specGroups.set(row.attributeId, group);
  }
  const specs = [...specGroups.entries()]
    .sort((a, b) => a[1].sortOrder - b[1].sortOrder || a[0] - b[0])
    .map(([attributeId, group]) => ({ key: `spec-${attributeId}`, attributeId, valueIds: group.valueIds.sort((a, b) => a - b) }));

  const pricing = {
    basePrice: num(product.basePrice),
    salePrice: num(product.salePrice),
    discountPercent: product.discountPercent,
  };
  const discounted = pricing.salePrice < pricing.basePrice;
  // Show what the stored prices mean: a whole percent that reproduces the sale price → percent mode.
  const percentMode =
    !discounted ||
    (pricing.discountPercent !== null && resolvePricing(pricing.basePrice, "percent", null, pricing.discountPercent)?.salePrice === pricing.salePrice);

  const name = pickTranslation(product.translations, locale);
  const images: ProductEditorImage[] = product.images.map((image) => {
    const alt: Partial<Record<LocaleCode, string>> = {};
    for (const row of image.translations) alt[fromDbLocale(row.locale)] = row.altText;
    return { id: image.id, url: image.url, thumbUrl: image.thumbUrl, alt };
  });

  const values: ProductFormInput = {
    categoryId: product.categoryId,
    brandId: product.brandId,
    sellerId: product.sellerId,
    sku: product.sku,
    isActive: product.isActive,
    deliveryDays: product.deliveryDays,
    basePrice: pricing.basePrice,
    priceMode: percentMode ? "percent" : "sale",
    salePrice: discounted ? pricing.salePrice : null,
    discountPercent: discounted ? pricing.discountPercent : null,
    secondAxis,
    variants: product.variants.map((variant) => ({
      id: variant.id,
      key: `v-${variant.id}`,
      sku: variant.sku,
      colorValueId: variant.colorValueId,
      optionValueId: secondAxis === "none" ? null : variant.sizeValueId,
      price: num(variant.price),
      stock: variant.stock,
      originalStock: variant.stock,
    })),
    specs,
    translations,
  };

  return {
    id: product.id,
    values,
    saved,
    concurrency: {
      updatedAt: product.updatedAt.toISOString(),
      variantsVersion: variantsVersionOf(product.variants),
      specsVersion: specsVersionOf(specRows),
      baseline: baselineOf(saved),
    },
    images,
    summary: {
      name: name?.name ?? null,
      nameLocale: name ? fromDbLocale(name.locale) : null,
      isActive: product.isActive,
      rating: num(product.rating),
      reviewsCount: product.reviewsCount,
      soldCount: product.soldCount,
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
      ordered: product._count.orderItems > 0,
      variantImageCount: product.variants.reduce((sum, variant) => sum + variant._count.images, 0),
    },
  };
}

/** Choices for the editor's selects, named in the admin locale (English fallback). */
export async function getProductEditorOptions(user: StaffUser, locale: LocaleCode): Promise<ProductEditorOptions> {
  const filter = translationFilter(locale);
  const [tree, brands, sellers, ownSeller, attributes] = await Promise.all([
    getAdminCategoryTree(locale),
    prisma.brand.findMany({ select: { id: true, slug: true, translations: { where: filter, select: { locale: true, name: true } } } }),
    isAdmin(user) ? prisma.seller.findMany({ select: { id: true, translations: { where: filter, select: { locale: true, name: true } } } }) : null,
    !isAdmin(user) && user.sellerId !== null
      ? prisma.seller.findUnique({ where: { id: user.sellerId }, select: { id: true, translations: { where: filter, select: { locale: true, name: true } } } })
      : null,
    prisma.attribute.findMany({
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      select: {
        id: true,
        key: true,
        translations: { where: filter, select: { locale: true, name: true } },
        values: {
          orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
          select: { id: true, key: true, colorHex: true, translations: { where: filter, select: { locale: true, value: true } } },
        },
      },
    }),
  ]);
  const collator = new Intl.Collator(locale);
  const valueOptions = (values: (typeof attributes)[number]["values"]): ValueOption[] =>
    values.map((value) => ({ id: value.id, key: value.key, label: pickTranslation(value.translations, locale)?.value ?? value.key, colorHex: value.colorHex }));
  const attributeName = (key: string): string => {
    const attribute = attributes.find((entry) => entry.key === key);
    return attribute ? (pickTranslation(attribute.translations, locale)?.name ?? key) : key;
  };
  const byKey = (key: string) => attributes.find((entry) => entry.key === key);
  const specAttributes: SpecAttributeOption[] = attributes
    .filter((attribute) => !AXIS_KEYS.has(attribute.key))
    .map((attribute) => ({
      id: attribute.id,
      key: attribute.key,
      name: pickTranslation(attribute.translations, locale)?.name ?? attribute.key,
      multiple: MULTI_VALUE_SPEC_KEYS.includes(attribute.key),
      values: valueOptions(attribute.values),
    }));
  const sellerName = (row: { id: number; translations: { locale: Locale; name: string }[] }) =>
    pickTranslation(row.translations, locale)?.name ?? `#${row.id}`;

  return {
    tree,
    brands: brands
      .map((brand) => ({ id: brand.id, slug: brand.slug, name: pickTranslation(brand.translations, locale)?.name ?? brand.slug }))
      .sort((a, b) => collator.compare(a.name, b.name)),
    sellers: sellers ? sellers.map((row) => ({ id: row.id, name: sellerName(row) })).sort((a, b) => collator.compare(a.name, b.name)) : null,
    ownSeller: ownSeller ? { id: ownSeller.id, name: sellerName(ownSeller) } : null,
    axisNames: { color: attributeName("color"), size: attributeName("size"), storage: attributeName("storage") },
    colorValues: valueOptions(byKey("color")?.values ?? []),
    axisValues: { size: valueOptions(byKey("size")?.values ?? []), storage: valueOptions(byKey("storage")?.values ?? []) },
    specAttributes,
    siteUrl: SITE_URL.replace(/\/+$/, ""),
    isAdmin: isAdmin(user),
  };
}

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

export type SaveProductFailure = AdminActionFailure & { message?: string };
export type SaveProductOutcome = { ok: true; id: number; created: boolean } | SaveProductFailure;

export interface SaveProductInput {
  id: number | null;
  values: ProductFormValues;
  concurrency: ProductConcurrency;
}

/** Thrown inside the transaction to roll it back with a typed failure. */
class SaveAbort extends Error {
  readonly failure: SaveProductFailure;

  constructor(failure: SaveProductFailure) {
    super(failure.error);
    this.name = "SaveAbort";
    this.failure = failure;
  }
}

const conflictFailure = (message?: string, fieldErrors?: AdminFieldErrors): SaveProductFailure => ({
  ok: false,
  error: "conflict",
  ...(message ? { message } : {}),
  ...(fieldErrors ? { fieldErrors } : {}),
});
const validationFailureOf = (fieldErrors: AdminFieldErrors): SaveProductFailure => ({ ok: false, error: "validation", fieldErrors });

interface AttributeRef {
  id: number;
  key: string;
  valueIds: Set<number>;
}

/** Field errors for references the client cannot vouch for: category leaf, brand, seller, attribute values, uniqueness. */
async function checkReferences(id: number | null, sellerId: number | null, values: ProductFormValues): Promise<{ errors: AdminFieldErrors; attributes: AttributeRef[] }> {
  const errors: AdminFieldErrors = {};
  const [category, brand, seller, attributeRows, skuOwner, variantOwners] = await Promise.all([
    prisma.category.findUnique({ where: { id: values.categoryId }, select: { id: true, _count: { select: { children: true } } } }),
    values.brandId !== null ? prisma.brand.findUnique({ where: { id: values.brandId }, select: { id: true } }) : null,
    sellerId !== null ? prisma.seller.findUnique({ where: { id: sellerId }, select: { id: true } }) : null,
    prisma.attribute.findMany({ select: { id: true, key: true, values: { select: { id: true } } } }),
    prisma.product.findFirst({ where: { sku: values.sku, ...(id !== null ? { NOT: { id } } : {}) }, select: { id: true } }),
    prisma.productVariant.findMany({
      where: { sku: { in: values.variants.map((variant) => variant.sku) }, ...(id !== null ? { NOT: { productId: id } } : {}) },
      select: { sku: true },
    }),
  ]);
  if (!category) errors.categoryId = productError("categoryMissing");
  else if (category._count.children > 0) errors.categoryId = productError("categoryNotLeaf");
  if (values.brandId !== null && !brand) errors.brandId = productError("brandMissing");
  if (sellerId === null) errors.sellerId = formError("required");
  else if (!seller) errors.sellerId = productError("sellerMissing");
  if (skuOwner) errors.sku = productError("skuTaken");

  const attributes: AttributeRef[] = attributeRows.map((row) => ({ id: row.id, key: row.key, valueIds: new Set(row.values.map((value) => value.id)) }));
  const color = attributes.find((attribute) => attribute.key === "color");
  const axis = values.secondAxis === "none" ? null : attributes.find((attribute) => attribute.key === values.secondAxis);
  if (values.secondAxis !== "none" && !axis) errors.secondAxis = formError("option");
  const takenSkus = new Set(variantOwners.map((row) => row.sku.toLowerCase()));
  values.variants.forEach((variant, index) => {
    if (variant.colorValueId !== null && !color?.valueIds.has(variant.colorValueId)) errors[`variants.${index}.colorValueId`] = formError("option");
    if (variant.optionValueId !== null && !axis?.valueIds.has(variant.optionValueId)) errors[`variants.${index}.optionValueId`] = formError("option");
    if (takenSkus.has(variant.sku.toLowerCase())) errors[`variants.${index}.sku`] = productError("variantSkuTaken");
  });
  values.specs.forEach((spec, index) => {
    const attribute = attributes.find((entry) => entry.id === spec.attributeId);
    if (!attribute || AXIS_KEYS.has(attribute.key)) {
      errors[`specs.${index}.attributeId`] = formError("option");
      return;
    }
    if (spec.valueIds.some((valueId) => !attribute.valueIds.has(valueId))) errors[`specs.${index}.valueIds`] = productError("valueMismatch");
  });

  // Slugs of filled locales (re-checked inside the transaction).
  await Promise.all(
    LOCALE_CODES.map(async (locale) => {
      const slug = values.translations[locale].slug;
      if (!slug) return;
      const free = await ensureUniqueSlug("product", locale, slug, id);
      if (free !== slug) errors[`translations.${locale}.slug`] = formError("slugTaken");
    }),
  );
  return { errors, attributes };
}

type AuditRows = Record<string, Record<string, unknown> | null>;

/** Variant fields as the audit log records them (keyed by SKU). */
const variantAudit = (row: { sku: string; price: Prisma.Decimal | number; stock: number; colorValueId: number | null; sizeValueId: number | null }) => ({
  price: num(row.price),
  stock: row.stock,
  colorValueId: row.colorValueId,
  sizeValueId: row.sizeValueId,
});

/** Saves the variants; returns their before / after rows keyed by SKU for the audit entry. */
async function saveVariants(tx: Db, productId: number, created: boolean, values: ProductFormValues, concurrency: ProductConcurrency): Promise<KeyedDiff> {
  const existing = await tx.productVariant.findMany({
    where: { productId },
    orderBy: { id: "asc" },
    select: { id: true, sku: true, price: true, stock: true, colorValueId: true, sizeValueId: true },
  });
  if (!created && variantsVersionOf(existing) !== concurrency.variantsVersion) throw new SaveAbort(conflictFailure(productError("variantsChanged")));
  const byId = new Map(existing.map((variant) => [variant.id, variant]));
  if (values.variants.some((variant) => variant.id !== null && !byId.has(variant.id))) throw new SaveAbort(conflictFailure(productError("variantsChanged")));

  const kept = new Set(values.variants.map((variant) => variant.id).filter((variantId): variantId is number => variantId !== null));
  const removed = existing.filter((variant) => !kept.has(variant.id)).map((variant) => variant.id);
  // CartItems of removed variants cascade; OrderItem.variantId is set to null (the order keeps its snapshots).
  if (removed.length > 0) await tx.productVariant.deleteMany({ where: { productId, id: { in: removed } } });

  // SKUs are globally unique: move renamed rows out of the way first so two variants can swap SKUs.
  const renamed = values.variants.filter((variant) => variant.id !== null && byId.get(variant.id)?.sku !== variant.sku);
  const stamp = Date.now().toString(36);
  for (const variant of renamed) await tx.productVariant.update({ where: { id: variant.id as number }, data: { sku: `~${variant.id}-${stamp}` } });

  for (const variant of values.variants) {
    if (variant.id === null) continue;
    const before = byId.get(variant.id);
    if (!before) continue;
    const data: Prisma.ProductVariantUncheckedUpdateInput = {};
    if (before.sku !== variant.sku) data.sku = variant.sku;
    if (cents(before.price) !== Math.round(variant.price * 100)) data.price = variant.price;
    if (before.colorValueId !== variant.colorValueId) data.colorValueId = variant.colorValueId;
    if (before.sizeValueId !== variant.optionValueId) data.sizeValueId = variant.optionValueId;
    // Stock only when the person changed it: orders decrement stock while the editor is open.
    if (variant.originalStock === null || variant.stock !== variant.originalStock) data.stock = variant.stock;
    if (Object.keys(data).length > 0) await tx.productVariant.update({ where: { id: variant.id }, data });
  }

  const added = values.variants.filter((variant) => variant.id === null);
  if (added.length > 0) {
    await tx.productVariant.createMany({
      data: added.map((variant) => ({
        productId,
        sku: variant.sku,
        price: variant.price,
        stock: variant.stock,
        colorValueId: variant.colorValueId,
        sizeValueId: variant.optionValueId,
      })),
    });
  }
  await syncVariantFacets(tx, productId);

  // Audit: rows keyed by the SKU they end up with (a renamed variant shows its old SKU as a field).
  const before: AuditRows = {};
  const after: AuditRows = {};
  for (const variant of values.variants) {
    const old = variant.id !== null ? byId.get(variant.id) : undefined;
    // Stock the editor did not change is left out (orders move it while the editor is open).
    const stockTouched = variant.originalStock === null || variant.stock !== variant.originalStock;
    const next = { price: variant.price, stock: stockTouched ? variant.stock : (old?.stock ?? variant.stock), colorValueId: variant.colorValueId, sizeValueId: variant.optionValueId };
    before[variant.sku] = old ? { ...(old.sku !== variant.sku ? { sku: old.sku } : {}), ...variantAudit(old) } : null;
    after[variant.sku] = old && old.sku !== variant.sku ? { sku: variant.sku, ...next } : next;
  }
  for (const variant of existing) if (!kept.has(variant.id)) {
    before[variant.sku] = variantAudit(variant);
    after[variant.sku] = null;
  }
  return keyedDiff(before, after);
}

/** Saves the non-axis specs; returns the sorted "attributeId:valueId" pairs before and after. */
async function saveSpecs(
  tx: Db,
  productId: number,
  created: boolean,
  values: ProductFormValues,
  concurrency: ProductConcurrency,
  attributes: AttributeRef[],
): Promise<{ before: string[]; after: string[] }> {
  const axisIds = attributes.filter((attribute) => AXIS_KEYS.has(attribute.key)).map((attribute) => attribute.id);
  const existing = await tx.productAttribute.findMany({
    where: { productId, ...(axisIds.length ? { attributeId: { notIn: axisIds } } : {}) },
    select: { attributeId: true, valueId: true },
  });
  if (!created && specsVersionOf(existing) !== concurrency.specsVersion) throw new SaveAbort(conflictFailure(productError("specsChanged")));
  const key = (attributeId: number, valueId: number) => `${attributeId}:${valueId}`;
  const wanted = new Map<string, { attributeId: number; valueId: number }>();
  for (const spec of values.specs) for (const valueId of spec.valueIds) wanted.set(key(spec.attributeId, valueId), { attributeId: spec.attributeId, valueId });
  const have = new Set(existing.map((row) => key(row.attributeId, row.valueId)));
  const stale = existing.filter((row) => !wanted.has(key(row.attributeId, row.valueId)));
  if (stale.length > 0) {
    await tx.productAttribute.deleteMany({ where: { productId, OR: stale.map((row) => ({ attributeId: row.attributeId, valueId: row.valueId })) } });
  }
  const missing = [...wanted.entries()].filter(([entry]) => !have.has(entry)).map(([, row]) => row);
  if (missing.length > 0) await tx.productAttribute.createMany({ data: missing.map((row) => ({ productId, ...row })), skipDuplicates: true });
  return { before: [...have].sort(), after: [...wanted.keys()].sort() };
}

/** A translation row as the audit log records it (long texts shortened). */
function translationAudit(values: ProductTranslationValues): Record<string, unknown> {
  return {
    name: values.name,
    slug: values.slug,
    shortDescription: compactText(values.shortDescription),
    description: compactText(values.description),
    metaTitle: values.metaTitle,
    metaDescription: values.metaDescription,
  };
}

/** Saves the translations (three-way merge); returns the changed locales for the audit entry. */
async function saveTranslations(tx: Db, productId: number, values: ProductFormValues, concurrency: ProductConcurrency): Promise<KeyedDiff> {
  const rows = await tx.productTranslation.findMany({ where: { productId } });
  const byLocale = new Map(rows.map((row) => [fromDbLocale(row.locale), row]));
  const slugErrors: AdminFieldErrors = {};
  const auditBefore: AuditRows = {};
  const auditAfter: AuditRows = {};
  for (const locale of LOCALE_CODES) {
    const form = normalizeTranslation(values.translations[locale]);
    const formEmpty = isEmptyTranslation(form);
    const row = byLocale.get(locale);
    const stored = row ? rowValues(row) : null;
    if (stored ? sameTranslation(form, stored) : formEmpty) continue; // unchanged: keeps its needsReview

    const baseline = concurrency.baseline[locale] ?? null;
    if (translationHash(stored) !== baseline) {
      // Someone else changed this locale since the editor loaded it.
      if ((formEmpty ? null : translationHash(form)) === baseline) continue; // the editor did not touch it: keep theirs
      const language = getLocaleConfig(locale).nativeName;
      throw new SaveAbort(
        conflictFailure(productError("translationConflict", { language }), { [`translations.${locale}.name`]: productError("translationConflict", { language }) }),
      );
    }

    const dbLocale = toDbLocale(locale);
    if (formEmpty) {
      // English is required (the schema refuses it); other languages: no values → no row.
      if (row && locale !== DEFAULT_LOCALE) {
        await tx.productTranslation.delete({ where: { id: row.id } });
        auditBefore[locale] = stored ? translationAudit(stored) : null;
        auditAfter[locale] = null;
      }
      continue;
    }
    const free = await ensureUniqueSlug("product", locale, form.slug, productId, tx);
    if (free !== form.slug) {
      slugErrors[`translations.${locale}.slug`] = formError("slugTaken");
      continue;
    }
    auditBefore[locale] = stored ? translationAudit(stored) : null;
    auditAfter[locale] = translationAudit(form);
    const data = {
      name: form.name,
      slug: form.slug,
      description: form.description,
      shortDescription: form.shortDescription || null,
      metaTitle: form.metaTitle || null,
      metaDescription: form.metaDescription || null,
      // A person wrote or checked this text.
      needsReview: false,
    };
    await tx.productTranslation.upsert({
      where: { productId_locale: { productId, locale: dbLocale } },
      create: { productId, locale: dbLocale, ...data },
      update: data,
    });
  }
  if (Object.keys(slugErrors).length > 0) throw new SaveAbort(validationFailureOf(slugErrors));
  return keyedDiff(auditBefore, auditAfter);
}

const PRODUCT_AUDIT_SELECT = {
  sku: true,
  categoryId: true,
  brandId: true,
  sellerId: true,
  isActive: true,
  deliveryDays: true,
  basePrice: true,
  salePrice: true,
  discountPercent: true,
} satisfies Prisma.ProductSelect;

/** One "product.create" / "product.update" entry: main fields, then variants, specs and translations (changed parts only). */
function productSaveEntry(
  productId: number,
  main: { before: Record<string, unknown> | null; after: Record<string, unknown> },
  variants: KeyedDiff,
  specs: { before: string[]; after: string[] },
  translations: KeyedDiff,
): AdminLogEntry | null {
  if (main.before === null) {
    return {
      action: "product.create",
      entity: "product",
      entityId: productId,
      before: null,
      after: { ...main.after, variants: variants.after, specs: specs.after, translations: translations.after },
    };
  }
  const diff = changedFields(main.before, main.after);
  const before: Record<string, unknown> = { ...diff.before };
  const after: Record<string, unknown> = { ...diff.after };
  if (!isEmptyDiff(variants)) {
    before.variants = variants.before;
    after.variants = variants.after;
  }
  if (specs.before.join() !== specs.after.join()) {
    before.specs = specs.before;
    after.specs = specs.after;
  }
  if (!isEmptyDiff(translations)) {
    before.translations = translations.before;
    after.translations = translations.after;
  }
  if (Object.keys(after).length === 0 && Object.keys(before).length === 0) return null;
  return { action: "product.update", entity: "product", entityId: productId, before, after };
}

/**
 * Creates (id null) or updates a product with its variants, specs and translations in one
 * transaction. Sellers are forced to their own seller and may only edit their products
 * (AdminAccessError otherwise). See the file header for the concurrency rules.
 */
export async function saveProductAs(user: StaffUser, input: SaveProductInput): Promise<SaveProductOutcome> {
  const { id, values, concurrency } = input;
  if (id !== null) {
    await assertProductAccess(user, id);
    if (!concurrency.updatedAt || Number.isNaN(Date.parse(concurrency.updatedAt))) return conflictFailure();
  } else if (!isAdmin(user) && user.sellerId === null) {
    throw new AdminAccessError("forbidden", `unlinked seller account ${user.id} tried to create a product`);
  }
  // Sellers never choose the seller: new products are theirs, existing ones stay theirs.
  const sellerId = isAdmin(user) ? values.sellerId : user.sellerId;

  const { errors, attributes } = await checkReferences(id, sellerId, values);
  if (Object.keys(errors).length > 0) return validationFailureOf(errors);

  const pricing = resolvePricing(values.basePrice, values.priceMode, values.salePrice, values.discountPercent);
  if (!pricing) return validationFailureOf({ basePrice: formError("number") });

  const productData = {
    categoryId: values.categoryId,
    brandId: values.brandId,
    sellerId: sellerId as number,
    sku: values.sku,
    isActive: values.isActive,
    deliveryDays: values.deliveryDays,
    basePrice: pricing.basePrice,
    salePrice: pricing.salePrice,
    discountPercent: pricing.discountPercent,
  };

  try {
    const productId = await prisma.$transaction(
      async (tx) => {
        // Leaf rule again, under the category lock and before the first write (checkReferences ran
        // outside the transaction): a subcategory created meanwhile under this category refuses the save.
        const placement = (await lockCategoriesForProducts(tx, [values.categoryId])).get(values.categoryId);
        if (placement === "missing") throw new SaveAbort(validationFailureOf({ categoryId: productError("categoryMissing") }));
        if (placement === "notLeaf") throw new SaveAbort(validationFailureOf({ categoryId: productError("categoryNotLeaf") }));
        let targetId: number;
        let mainBefore: Record<string, unknown> | null = null;
        if (id === null) {
          targetId = (await tx.product.create({ data: productData, select: { id: true } })).id;
        } else {
          // Read before the conditional update: when the update matches, nothing changed in between.
          const current = await tx.product.findUnique({ where: { id }, select: PRODUCT_AUDIT_SELECT });
          mainBefore = current ? { ...current } : null;
          const updated = await tx.product.updateMany({
            where: { AND: [{ id }, productScope(user), { updatedAt: new Date(concurrency.updatedAt as string) }] },
            data: { ...productData, updatedAt: new Date() },
          });
          if (updated.count === 0 || !current) throw new SaveAbort(conflictFailure());
          targetId = id;
        }
        const variants = await saveVariants(tx, targetId, id === null, values, concurrency);
        const specs = await saveSpecs(tx, targetId, id === null, values, concurrency, attributes);
        const translations = await saveTranslations(tx, targetId, values, concurrency);
        await writeAdminLogs(tx, user, [productSaveEntry(targetId, { before: mainBefore, after: productData }, variants, specs, translations)]);
        return targetId;
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    return { ok: true, id: productId, created: id === null };
  } catch (error) {
    if (error instanceof SaveAbort) {
      if (error.failure.error === "conflict" && id !== null && (await prisma.product.count({ where: { id } })) === 0) return { ok: false, error: "not_found" };
      return error.failure;
    }
    if (isKnownError(error, "P2002")) {
      // A concurrent write took a unique value between the checks and the commit: find which one.
      const again = await checkReferences(id, sellerId, values);
      return Object.keys(again.errors).length > 0 ? validationFailureOf(again.errors) : conflictFailure();
    }
    if (isKnownError(error, "P2003") || isKnownError(error, "P2025")) return conflictFailure();
    // Rolled back to break a deadlock with a concurrent write (nothing was saved): reload and save again.
    if (isTransactionDeadlock(error)) return conflictFailure();
    throw error;
  }
}

// ---------------------------------------------------------------------------
// List actions
// ---------------------------------------------------------------------------

/** Activates / deactivates products (all must be in scope). Returns the number changed. */
export async function setProductsActiveAs(user: StaffUser, ids: readonly number[], active: boolean): Promise<number> {
  await assertProductsAccess(user, ids);
  const unique = [...new Set(ids)].sort((a, b) => a - b);
  if (unique.length === 0) return 0;
  return prisma.$transaction(async (tx) => {
    // Locked read of the current flags (id order), so the audit entries name exactly the products that changed.
    const current = await tx.$queryRaw<{ id: number; isActive: number | boolean }[]>`
      SELECT id, isActive FROM \`Product\` WHERE id IN (${Prisma.join(unique)}) ORDER BY id FOR UPDATE`;
    const result = await tx.product.updateMany({ where: { AND: [{ id: { in: unique } }, productScope(user)] }, data: { isActive: active } });
    await writeAdminLogs(
      tx,
      user,
      current
        .filter((row) => Boolean(Number(row.isActive)) !== active)
        .map((row) => ({
          action: active ? "product.activate" : "product.deactivate",
          entity: "product" as const,
          entityId: Number(row.id),
          before: { isActive: !active },
          after: { isActive: active },
        })),
    );
    return result.count;
  });
}

/** Why products were not deleted: product ids per reason (nothing is deleted when any list is non-empty). */
export interface DeleteProductsBlocked {
  /** In an order (OrderItem → Product is RESTRICT): deactivate instead. */
  ordered: number[];
  /**
   * SELLER only: has customer reviews or questions (approved or waiting). They would go
   * with the product (cascade) although only admins moderate them; deactivating keeps them.
   */
  reviewed: number[];
  /** A banner links to `/p/{id}`: the slide would lead to a 404. */
  banners: number[];
}

export type DeleteProductsOutcome =
  | { ok: true; deleted: number }
  | { ok: false; error: "in_use"; inUseIds: number[]; blocked: DeleteProductsBlocked }
  /** Deadlocked twice with a concurrent write (an order, a review): reload and try again. */
  | { ok: false; error: "conflict" };

const distinctProductIds = (rows: readonly { productId: number }[]): number[] => [...new Set(rows.map((row) => row.productId))].sort((a, b) => a - b);

async function deleteBlockers(db: Db, ids: readonly number[], sellerRules: boolean): Promise<DeleteProductsBlocked> {
  const where = { productId: { in: [...ids] } };
  const [ordered, reviews, questions, banners] = await Promise.all([
    db.orderItem.findMany({ where, distinct: ["productId"], select: { productId: true } }),
    sellerRules ? db.review.findMany({ where, distinct: ["productId"], select: { productId: true } }) : [],
    sellerRules ? db.question.findMany({ where, distinct: ["productId"], select: { productId: true } }) : [],
    bannerLinkCounts(db, "product", ids),
  ]);
  return {
    ordered: distinctProductIds(ordered),
    reviewed: distinctProductIds([...reviews, ...questions]),
    banners: [...banners.keys()].sort((a, b) => a - b),
  };
}

function blockedOutcome(blocked: DeleteProductsBlocked): DeleteProductsOutcome | null {
  const inUseIds = [...new Set([...blocked.ordered, ...blocked.reviewed, ...blocked.banners])].sort((a, b) => a - b);
  return inUseIds.length > 0 ? { ok: false, error: "in_use", inUseIds, blocked } : null;
}

/**
 * Deletes products with their translations, images, variants, specs, reviews and
 * questions (cascades), then their uploaded files. Refused (`in_use` + `blocked`,
 * nothing deleted) when any of them appears in an order, when a banner links to it, and
 * — for a SELLER — when it has customer reviews or questions (moderation is admin-only,
 * so a seller must not be able to wipe criticism by deleting and recreating a product):
 * deactivate those instead. The checks run in the delete's transaction after the
 * product rows are locked, so an order / review / question created meanwhile either is
 * seen by them or waits and then fails its foreign-key check.
 */
export async function deleteProductsAs(user: StaffUser, ids: readonly number[]): Promise<DeleteProductsOutcome> {
  const unique = [...new Set(ids)];
  await assertProductsAccess(user, unique);
  if (unique.length === 0) return { ok: true, deleted: 0 };
  const sellerRules = !isAdmin(user);
  for (let attempt = 0; ; attempt += 1) {
    let outcome: DeleteProductsOutcome;
    try {
      outcome = await prisma.$transaction(
        async (tx): Promise<DeleteProductsOutcome> => {
          await tx.$queryRaw`SELECT id FROM Product WHERE id IN (${Prisma.join(unique)}) ORDER BY id FOR UPDATE`;
          const blocked = blockedOutcome(await deleteBlockers(tx, unique, sellerRules));
          if (blocked) return blocked;
          const doomed = await tx.product.findMany({
            where: { AND: [{ id: { in: unique } }, productScope(user)] },
            select: { id: true, ...PRODUCT_AUDIT_SELECT, translations: { where: { locale: toDbLocale(DEFAULT_LOCALE) }, select: { name: true, slug: true } } },
          });
          const deleted = (await tx.product.deleteMany({ where: { AND: [{ id: { in: unique } }, productScope(user)] } })).count;
          await writeAdminLogs(
            tx,
            user,
            doomed.map(({ id: productId, translations, ...main }) => ({
              action: "product.delete",
              entity: "product" as const,
              entityId: productId,
              before: { ...main, name: translations[0]?.name ?? null, slug: translations[0]?.slug ?? null },
              after: null,
            })),
          );
          return { ok: true, deleted };
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
    } catch (error) {
      if (isTransactionDeadlock(error)) {
        if (attempt === 0) continue;
        return { ok: false, error: "conflict" };
      }
      // OrderItem → Product is RESTRICT: a row that still slipped in refuses the delete.
      if (isKnownError(error, "P2003")) return blockedOutcome(await deleteBlockers(prisma, unique, sellerRules)) ?? { ok: false, error: "conflict" };
      throw error;
    }
    if (outcome.ok) {
      for (const productId of unique) {
        try {
          await deleteEntityUploads("product", productId);
        } catch (error) {
          console.error(`[admin/products] could not remove the uploads of product ${productId}`, error);
        }
      }
    }
    return outcome;
  }
}

// ---------------------------------------------------------------------------
// Images (saved immediately, outside the editor form)
// ---------------------------------------------------------------------------

/** An UploadErrorCode, an AdminActionError code or an admin.* message key (for ImageUploader). */
export type ImageActionError = string;
export type AddImageOutcome = { ok: true; image: ProductEditorImage } | { ok: false; error: ImageActionError };

class TooManyImages extends Error {}

/** Validates + stores an uploaded file (F4 pipeline) and appends it as the product's last image. */
export async function addProductImageAs(user: StaffUser, productId: number, file: Blob): Promise<AddImageOutcome> {
  await assertProductAccess(user, productId);
  const tooMany = productError("tooManyImages", { max: MAX_PRODUCT_IMAGES });
  if ((await prisma.productImage.count({ where: { productId } })) >= MAX_PRODUCT_IMAGES) return { ok: false, error: tooMany };
  const uploaded = await uploadImageAs(user, { kind: "product", entityId: productId, file });
  if (!uploaded.ok) return uploaded;
  try {
    const image = await prisma.$transaction(async (tx) => {
      const stats = await tx.productImage.aggregate({ where: { productId }, _max: { sortOrder: true }, _count: { _all: true } });
      if (stats._count._all >= MAX_PRODUCT_IMAGES) throw new TooManyImages();
      const created = await tx.productImage.create({
        data: { productId, url: uploaded.url, thumbUrl: uploaded.thumbUrl, sortOrder: (stats._max.sortOrder ?? -1) + 1 },
        select: { id: true, url: true, thumbUrl: true },
      });
      await writeAdminLog(tx, user, { action: "product.imageAdd", entity: "product", entityId: productId, before: null, after: { imageId: created.id, url: created.url } });
      return created;
    });
    return { ok: true, image: { ...image, alt: {} } };
  } catch (error) {
    await deleteUploadedImage(uploaded.url, { scope: { kind: "product", entityId: productId } }).catch(() => false);
    if (error instanceof TooManyImages) return { ok: false, error: tooMany };
    if (isKnownError(error, "P2003")) return { ok: false, error: "not_found" };
    throw error;
  }
}

/** Removes one image row (and its uploaded files when no other row uses them). */
export async function removeProductImageAs(user: StaffUser, productId: number, imageId: number): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  await assertProductAccess(user, productId);
  const image = await prisma.productImage.findFirst({ where: { id: imageId, productId }, select: { url: true } });
  if (!image) return { ok: false, error: "not_found" };
  const removed = await prisma.$transaction(async (tx) => {
    const result = await tx.productImage.deleteMany({ where: { id: imageId, productId } });
    if (result.count > 0) {
      await writeAdminLog(tx, user, { action: "product.imageRemove", entity: "product", entityId: productId, before: { imageId, url: image.url }, after: null });
    }
    return result.count;
  });
  if (removed === 0) return { ok: false, error: "not_found" };
  if ((await prisma.productImage.count({ where: { url: image.url } })) === 0) {
    await deleteUploadedImage(image.url, { scope: { kind: "product", entityId: productId } }).catch((error: unknown) => {
      console.error(`[admin/products] could not remove ${image.url}`, error);
      return false;
    });
  }
  return { ok: true };
}

/** New image order (exactly the product's current image ids; otherwise `conflict`). */
export async function reorderProductImagesAs(user: StaffUser, productId: number, imageIds: readonly number[]): Promise<{ ok: true } | { ok: false; error: "conflict" }> {
  await assertProductAccess(user, productId);
  return prisma.$transaction(async (tx) => {
    const current = await tx.productImage.findMany({ where: { productId }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { id: true } });
    const wanted = new Set(imageIds);
    if (wanted.size !== imageIds.length || current.length !== imageIds.length || current.some((row) => !wanted.has(row.id))) {
      return { ok: false as const, error: "conflict" as const };
    }
    for (const [index, imageId] of imageIds.entries()) {
      await tx.productImage.update({ where: { id: imageId }, data: { sortOrder: index } });
    }
    const before = current.map((row) => row.id);
    if (before.join() !== imageIds.join()) {
      await writeAdminLog(tx, user, { action: "product.imageReorder", entity: "product", entityId: productId, before: { images: before }, after: { images: [...imageIds] } });
    }
    return { ok: true as const };
  });
}

/**
 * Alt text per locale for one image: an empty value removes that locale's row; a changed
 * value is saved as reviewed (a person wrote it); unchanged locales keep their flag.
 */
export async function saveProductImageAltAs(
  user: StaffUser,
  productId: number,
  imageId: number,
  alt: Partial<Record<LocaleCode, string>>,
): Promise<{ ok: true; alt: Partial<Record<LocaleCode, string>> } | { ok: false; error: "not_found" }> {
  await assertProductAccess(user, productId);
  return prisma.$transaction(async (tx) => {
    const image = await tx.productImage.findFirst({ where: { id: imageId, productId }, select: { id: true, translations: true } });
    if (!image) return { ok: false as const, error: "not_found" as const };
    const result: Partial<Record<LocaleCode, string>> = {};
    const auditBefore: Record<string, string | null> = {};
    const auditAfter: Record<string, string | null> = {};
    for (const locale of LOCALE_CODES) {
      const value = (alt[locale] ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 300);
      const dbLocale = toDbLocale(locale);
      const row = image.translations.find((entry) => entry.locale === dbLocale);
      if (!value) {
        if (row) {
          await tx.productImageTranslation.delete({ where: { id: row.id } });
          auditBefore[locale] = row.altText;
          auditAfter[locale] = null;
        }
        continue;
      }
      result[locale] = value;
      if (row?.altText === value) continue;
      await tx.productImageTranslation.upsert({
        where: { imageId_locale: { imageId, locale: dbLocale } },
        create: { imageId, locale: dbLocale, altText: value, needsReview: false },
        update: { altText: value, needsReview: false },
      });
      auditBefore[locale] = row?.altText ?? null;
      auditAfter[locale] = value;
    }
    if (Object.keys(auditAfter).length > 0) {
      await writeAdminLog(tx, user, { action: "productImage.update", entity: "productImage", entityId: imageId, before: { alt: auditBefore }, after: { alt: auditAfter } });
    }
    return { ok: true as const, alt: result };
  });
}

/** Name of a product for page titles (admin locale → English), scoped; null when out of scope. */
export async function getProductTitle(user: StaffUser, locale: LocaleCode, id: number): Promise<string | null> {
  if (!Number.isSafeInteger(id) || id <= 0 || id > INT_MAX) return null;
  const product = await prisma.product.findFirst({
    where: { AND: [{ id }, productScope(user)] },
    select: { sku: true, translations: { where: translationFilter(locale), select: { locale: true, name: true } } },
  });
  if (!product) return null;
  return pickTranslation(product.translations, locale)?.name ?? product.sku;
}

/** For tests and imports: the empty translation of a locale. */
export { emptyTranslation };
