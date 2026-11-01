/**
 * Translation workflow for admin content (SERVER ONLY — imports Prisma).
 *
 * Reads and writes the *Translation tables described by the registry in
 * src/lib/admin/translatable.ts. English is the source of every machine translation;
 * machine output is stored with needsReview = true until someone marks it reviewed.
 *
 *   getEntityTranslationStatuses(type, id)                 → Record<LocaleCode, TranslationStatus>
 *   getEntityTranslations(user, type, id)                  → every locale's values + statuses (editors)
 *   translateEntity(user, type, id, mode)                  → machine-translates from English
 *   updateTranslation(user, type, id, locale, fields, opt) → inline edit (validated)
 *   markReviewed(user, type, id, locales?)                 → needsReview = false
 *   markReviewedMany / translateMany(user, refs, …)        → bulk versions
 *   listTranslationIssues(user, filter)                    → paginated list across all entity types
 *   translationCompletion(user)                            → per-locale completion for the dashboard
 *   ensureUniqueSlug(kind, locale, slug, excludeId?)       → slug free in that locale
 *   generateSlug(kind, locale, text, options?)             → slugify + ensureUniqueSlug
 *
 * Access: product and productImage rows are seller-scoped (a SELLER only reaches the
 * rows of their own products, checked with assertProductsAccess); every other type is
 * ADMIN only. Violations throw AdminAccessError ("forbidden" / "not_found"), which
 * runAdminAction maps to `{ ok: false, error }`. Input problems throw TranslationError.
 *
 * These functions do not revalidate the storefront; the server actions that call them
 * revalidate the translated entity's pages with revalidateStorefront after a write (see
 * src/actions/admin/translations.ts).
 *
 * Audit (src/lib/admin/audit.ts), written in the write's transaction, entity = the
 * translated entity (auditEntityOfTranslatable): translation.update (inline edit: the
 * changed fields of the locale), translation.translate (machine translation: the written
 * fields per locale, one entry per entity), translation.review (the locales whose
 * needsReview flag was cleared). Long texts are shortened in the entries.
 */
import { Prisma, type Locale } from "@prisma/client";
import { formError } from "@/components/admin/form/schema";
import { storeNameField } from "@/lib/validation/settings";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import { AdminAccessError, assertProductsAccess, isAdmin, productScope, type StaffUser } from "@/lib/admin/access";
import { auditEntityOfTranslatable, compactText, isEmptyDiff, keyedDiff, writeAdminLog, writeAdminLogs, type AdminLogEntry } from "@/lib/admin/audit";
import {
  SOURCE_LOCALE,
  TARGET_LOCALES,
  entityEditHref,
  formatEntityKey,
  getEntityDef,
  statusesOf,
  translatableTypesFor,
  translationStatusOf,
  type TranslatableRef,
  type TranslatableType,
  type TranslationFieldDef,
  type TranslationRowState,
  type TranslationStatus,
  type TranslationValues,
} from "@/lib/admin/translatable";
import { fromDbLocale, toDbLocale } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import { isUploadUrlForEntity } from "@/lib/storage";
import { loadStoreNames } from "@/lib/store-name";
import { isValidSlug, normalizeSlugInput, slugify, truncateSlug, withSlugSuffix } from "@/lib/slugify";
import { getTranslator, TranslatorError, type Translator } from "@/lib/translate";

type Db = Prisma.TransactionClient;

const EN: Locale = "en";

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/**
 * - validation:        bad field values (fieldErrors: field name → i18n key)
 * - conflict:          the slug is taken by another entity in that locale (fieldErrors.slug)
 * - invalid_state:     nothing to translate from (no complete English row)
 * - translator_failed: the machine translation provider failed (nothing was written)
 */
export type TranslationErrorCode = "validation" | "conflict" | "invalid_state" | "translator_failed";

export class TranslationError extends Error {
  readonly code: TranslationErrorCode;
  readonly fieldErrors?: Record<string, string>;

  constructor(code: TranslationErrorCode, message?: string, fieldErrors?: Record<string, string>) {
    super(message ?? code);
    this.name = "TranslationError";
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

/** One locale of one entity, as editors show it. */
export interface EntityTranslationLocale {
  locale: LocaleCode;
  /** A row exists for this locale. */
  exists: boolean;
  needsReview: boolean;
  status: TranslationStatus;
  /** Every registry field of the type; null when empty or when there is no row. */
  values: TranslationValues;
}

export interface EntityTranslations {
  type: TranslatableType;
  id: number;
  /** Product of a productImage, attribute of an attributeValue; otherwise null. */
  parentId: number | null;
  /** English name (labelField), falling back to any locale; null when there is none. */
  label: string | null;
  /** Context line: SKU, category path, attribute name, banner position, product of an image, … */
  secondary: string | null;
  thumbUrl: string | null;
  /** Colour swatch of an attribute value (#RRGGBB) or null. */
  swatch: string | null;
  /** Locale-less admin edit link (see entityEditHref) or null. */
  editHref: string | null;
  /** False for a product image without English alt text (not part of the workload). */
  applicable: boolean;
  statuses: Record<LocaleCode, TranslationStatus>;
  locales: Record<LocaleCode, EntityTranslationLocale>;
}

/**
 * - "missing":     every non-English locale; fills only EMPTY fields (whose English value is
 *                  set). Never overwrites a non-empty field, reviewed or not.
 * - "needsReview": locales whose row awaits review; re-translates every field from English.
 * - "all":         every non-English locale; re-translates every field from English.
 * - LocaleCode[]:  those locales ("en" is ignored); re-translates every field from English.
 * In every mode a slug is (re)generated only when it is empty, or when the name is
 * re-translated and the existing slug was generated from the previous name of a row that
 * is not reviewed yet — so a reviewed or hand-edited URL never changes. Fields filled by
 * copying English (brand / shop names, banner images) are only filled when empty. English
 * fields that are empty never clear a translation. Every row written gets needsReview = true.
 */
export type TranslateMode = "missing" | "needsReview" | "all" | readonly LocaleCode[];

export interface TranslateEntityOptions {
  /** Provider override (tests); default getTranslator(). */
  translator?: Translator;
  /**
   * Restricts the mode to these target locales (mode "missing" + locales ["de"] = fill only German gaps).
   * "en" is ignored; an empty list means every target locale.
   */
  locales?: readonly LocaleCode[];
}

export interface TranslatedLocale {
  locale: LocaleCode;
  /** The row was created (it did not exist). */
  created: boolean;
  /** Field names that were written. */
  fields: string[];
  /** The whole row after the write. */
  values: TranslationValues;
}

export interface TranslateEntityResult {
  translated: TranslatedLocale[];
  /** Target locales left unchanged (nothing to fill / not selected by the mode). */
  skipped: LocaleCode[];
  statuses: Record<LocaleCode, TranslationStatus>;
  provider: Translator["id"];
}

export interface UpdateTranslationResult {
  created: boolean;
  needsReview: boolean;
  status: TranslationStatus;
  values: TranslationValues;
  statuses: Record<LocaleCode, TranslationStatus>;
}

export type TranslationListStatus = "issues" | "missing" | "needsReview" | "translated" | "all";

export interface TranslationIssueFilter {
  type?: TranslatableType | null;
  /** Restrict the status check to one locale (and return that locale's values as `target`). */
  locale?: LocaleCode | null;
  /** Default "issues" (missing or needsReview in the locale, or in any locale). "translated" without a locale = fully translated. */
  status?: TranslationListStatus | null;
  /** Searches names / slugs / SKUs / keys in every locale; "#12" or "12" also matches the id. */
  q?: string | null;
  /** 1-based; clamped to the last page. */
  page?: number;
  /** 1…100 (default 20). */
  pageSize?: number;
  /** By id: newest first (default) or oldest first. Types are always listed in registry order. */
  sort?: "newest" | "oldest";
}

export interface TranslationIssueRow {
  /** `${type}:${id}` — use as the table row id. */
  key: string;
  type: TranslatableType;
  id: number;
  parentId: number | null;
  label: string | null;
  secondary: string | null;
  thumbUrl: string | null;
  swatch: string | null;
  editHref: string | null;
  statuses: Record<LocaleCode, TranslationStatus>;
  /** Locales whose status is not "translated" (English included when it is broken). */
  issueLocales: LocaleCode[];
  /** English values (product descriptions are left out of lists; load them with getEntityTranslations). */
  source: TranslationValues;
  /** The filtered locale's row, when `filter.locale` is set. */
  target: { locale: LocaleCode; exists: boolean; needsReview: boolean; values: TranslationValues } | null;
}

export interface TranslationIssuePage {
  rows: TranslationIssueRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** Matching entities per type (only the types that were queried). */
  countsByType: Partial<Record<TranslatableType, number>>;
}

export interface LocaleCompletion {
  locale: LocaleCode;
  /** English, the source language. */
  isSource: boolean;
  /** Entities that should have a row in this locale. */
  total: number;
  translated: number;
  needsReview: number;
  missing: number;
  /** floor(translated / total × 100); 100 when total is 0. */
  percent: number;
}

export interface TypeCompletion {
  type: TranslatableType;
  total: number;
  /** Missing (entity, locale) pairs over the non-English locales. */
  missing: number;
  needsReview: number;
}

export interface TranslationCompletion {
  /** Every locale in switcher order (English first, flagged isSource). */
  locales: LocaleCompletion[];
  byType: TypeCompletion[];
  /** Entities in the user's scope (all types the role may translate). */
  totalEntities: number;
  /** Missing (entity, locale) pairs over the non-English locales. */
  missingCount: number;
  needsReviewCount: number;
  /** Translated share of all (entity, non-English locale) pairs, floored. */
  percent: number;
}

// ---------------------------------------------------------------------------
// Adapters: one per entity type (typed Prisma access)
// ---------------------------------------------------------------------------

interface RowRecord {
  locale: LocaleCode;
  needsReview: boolean;
  values: TranslationValues;
}

interface EntityRecord {
  id: number;
  parentId: number | null;
  secondary: string | null;
  thumbUrl: string | null;
  swatch: string | null;
  /** Terms the translator must keep verbatim (brand / shop names). */
  protect: string[];
  /** Product slugs: the brand slug when the English slug starts with it (seed style "brand-…"). */
  slugPrefix: string | null;
  rows: RowRecord[];
}

interface StatusCondition {
  locale: Locale;
  status: TranslationStatus;
}

interface EntityQuery {
  user: StaffUser;
  status: { combine: "or" | "and"; conditions: StatusCondition[] } | null;
  q: string;
}

interface CompletionGroups {
  total: number;
  groups: { locale: Locale; needsReview: boolean; count: number }[];
}

interface Adapter {
  /** Existing ids → owning product id (seller-scoped types) or null (admin-only types). */
  owners(ids: number[]): Promise<Map<number, number | null>>;
  /** Entities with all their translation rows; `full` adds long product descriptions. */
  load(ids: number[], full: boolean): Promise<EntityRecord[]>;
  /** Creates (with `create`) or updates (only the keys of `update`); needsReview undefined = unchanged. */
  upsert(db: Db, id: number, locale: Locale, create: TranslationValues, update: TranslationValues, needsReview?: boolean): Promise<void>;
  setReviewed(db: Db, ids: number[], locales: Locale[]): Promise<number>;
  count(query: EntityQuery): Promise<number>;
  findIds(query: EntityQuery, skip: number, take: number, desc: boolean): Promise<number[]>;
  completion(user: StaffUser): Promise<CompletionGroups>;
}

interface WhereSpec<EW, TW> {
  scope(user: StaffUser): EW;
  applicable?: EW;
  search(q: string): EW;
  complete(locale: Locale, needsReview?: boolean): TW;
  translations(filter: { some: TW } | { none: TW }): EW;
  and(list: EW[]): EW;
  or(list: EW[]): EW;
}

function conditionWhere<EW, TW>(spec: WhereSpec<EW, TW>, condition: StatusCondition): EW {
  switch (condition.status) {
    case "missing":
      return spec.translations({ none: spec.complete(condition.locale) });
    case "needsReview":
      return spec.translations({ some: spec.complete(condition.locale, true) });
    case "translated":
      return spec.translations({ some: spec.complete(condition.locale, false) });
  }
}

function entityWhere<EW, TW>(spec: WhereSpec<EW, TW>, query: EntityQuery): EW {
  const parts: EW[] = [spec.scope(query.user)];
  if (spec.applicable) parts.push(spec.applicable);
  if (query.q) parts.push(spec.search(query.q));
  if (query.status && query.status.conditions.length > 0) {
    const list = query.status.conditions.map((condition) => conditionWhere(spec, condition));
    parts.push(query.status.combine === "or" ? spec.or(list) : spec.and(list));
  }
  return spec.and(parts);
}

const NOT_EMPTY = { not: "" } as const;
const reviewFlag = (needsReview?: boolean) => (needsReview === undefined ? {} : { needsReview });

/** "#12" / "12" → 12. */
function idFromQuery(q: string): number | null {
  const match = /^#?(\d{1,10})$/.exec(q.trim());
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 && id <= 2_147_483_647 ? id : null;
}

const has = (values: TranslationValues, key: string): boolean => Object.prototype.hasOwnProperty.call(values, key);
/** NOT NULL column on create. */
const req = (values: TranslationValues, key: string): string => values[key] ?? "";
/** Nullable column on create. */
const opt = (values: TranslationValues, key: string): string | null => values[key] || null;
/** NOT NULL column on update (undefined = unchanged). */
const reqUp = (values: TranslationValues, key: string): string | undefined => (has(values, key) ? (values[key] ?? "") : undefined);
/** Nullable column on update (undefined = unchanged). */
const optUp = (values: TranslationValues, key: string): string | null | undefined => (has(values, key) ? values[key] || null : undefined);

function rowsOf<T extends { locale: Locale; needsReview: boolean }>(rows: T[], values: (row: T) => TranslationValues): RowRecord[] {
  return rows.map((row) => ({ locale: fromDbLocale(row.locale), needsReview: row.needsReview, values: values(row) }));
}

const enName = (rows: { name: string }[]): string | null => rows[0]?.name ?? null;

function groupsOf(rows: { locale: Locale; needsReview: boolean; _count: { _all: number } }[]): CompletionGroups["groups"] {
  return rows.map((row) => ({ locale: row.locale, needsReview: row.needsReview, count: row._count._all }));
}

function ownersMap(rows: { id: number; owner: number | null }[]): Map<number, number | null> {
  return new Map(rows.map((row) => [row.id, row.owner]));
}

// --- product -----------------------------------------------------------------

const productSpec: WhereSpec<Prisma.ProductWhereInput, Prisma.ProductTranslationWhereInput> = {
  scope: (user) => productScope(user),
  search: (q) => {
    const id = idFromQuery(q);
    return {
      OR: [
        ...(id ? [{ id }] : []),
        { sku: { contains: q } },
        { translations: { some: { name: { contains: q } } } },
        { translations: { some: { slug: { contains: q } } } },
      ],
    };
  },
  complete: (locale, needsReview) => ({ locale, name: NOT_EMPTY, slug: NOT_EMPTY, ...reviewFlag(needsReview) }),
  translations: (filter) => ({ translations: filter }),
  and: (list) => ({ AND: list }),
  or: (list) => ({ OR: list }),
};

const productAdapter: Adapter = {
  async owners(ids) {
    const rows = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return ownersMap(rows.map((row) => ({ id: row.id, owner: row.id })));
  },
  async load(ids, full) {
    const products = await prisma.product.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        sku: true,
        brand: { select: { slug: true, translations: { where: { locale: EN }, select: { name: true } } } },
        images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], take: 1, select: { url: true, thumbUrl: true } },
        translations: {
          select: { locale: true, needsReview: true, name: true, slug: true, shortDescription: true, metaTitle: true, metaDescription: true },
        },
      },
    });
    const descriptions = full
      ? await prisma.productTranslation.findMany({ where: { productId: { in: ids } }, select: { productId: true, locale: true, description: true } })
      : [];
    const descriptionOf = new Map(descriptions.map((row) => [`${row.productId}:${row.locale}`, row.description]));
    return products.map((product) => {
      const brandName = product.brand ? enName(product.brand.translations) : null;
      const enSlug = product.translations.find((row) => row.locale === EN)?.slug ?? "";
      const brandSlug = product.brand?.slug ?? null;
      return {
        id: product.id,
        parentId: null,
        secondary: product.sku,
        thumbUrl: product.images[0] ? (product.images[0].thumbUrl ?? product.images[0].url) : null,
        swatch: null,
        protect: brandName ? [brandName] : [],
        slugPrefix: brandSlug && enSlug.startsWith(`${brandSlug}-`) ? brandSlug : null,
        rows: rowsOf(product.translations, (row) => ({
          name: row.name,
          slug: row.slug,
          shortDescription: row.shortDescription,
          ...(full ? { description: descriptionOf.get(`${product.id}:${row.locale}`) || null } : {}),
          metaTitle: row.metaTitle,
          metaDescription: row.metaDescription,
        })),
      };
    });
  },
  async upsert(db, id, locale, create, update, needsReview) {
    await db.productTranslation.upsert({
      where: { productId_locale: { productId: id, locale } },
      create: {
        productId: id,
        locale,
        needsReview: needsReview ?? false,
        name: req(create, "name"),
        slug: req(create, "slug"),
        description: req(create, "description"),
        shortDescription: opt(create, "shortDescription"),
        metaTitle: opt(create, "metaTitle"),
        metaDescription: opt(create, "metaDescription"),
      },
      update: {
        name: reqUp(update, "name"),
        slug: reqUp(update, "slug"),
        description: reqUp(update, "description"),
        shortDescription: optUp(update, "shortDescription"),
        metaTitle: optUp(update, "metaTitle"),
        metaDescription: optUp(update, "metaDescription"),
        needsReview,
      },
    });
  },
  async setReviewed(db, ids, locales) {
    const result = await db.productTranslation.updateMany({
      where: { productId: { in: ids }, locale: { in: locales }, needsReview: true },
      data: { needsReview: false },
    });
    return result.count;
  },
  count: (query) => prisma.product.count({ where: entityWhere(productSpec, query) }),
  async findIds(query, skip, take, desc) {
    const rows = await prisma.product.findMany({ where: entityWhere(productSpec, query), select: { id: true }, orderBy: { id: desc ? "desc" : "asc" }, skip, take });
    return rows.map((row) => row.id);
  },
  async completion(user) {
    const [total, rows] = await Promise.all([
      prisma.product.count({ where: productScope(user) }),
      prisma.productTranslation.groupBy({
        by: ["locale", "needsReview"],
        where: { AND: [{ name: NOT_EMPTY, slug: NOT_EMPTY }, { product: productScope(user) }] },
        _count: { _all: true },
      }),
    ]);
    return { total, groups: groupsOf(rows) };
  },
};

// --- productImage ------------------------------------------------------------

/** Images with English alt text are the only ones that need translations. */
const imageApplicable: Prisma.ProductImageWhereInput = { translations: { some: { locale: EN, altText: NOT_EMPTY } } };

const imageSpec: WhereSpec<Prisma.ProductImageWhereInput, Prisma.ProductImageTranslationWhereInput> = {
  scope: (user) => ({ product: productScope(user) }),
  applicable: imageApplicable,
  search: (q) => {
    const id = idFromQuery(q);
    return {
      OR: [
        ...(id ? [{ id }, { productId: id }] : []),
        { translations: { some: { altText: { contains: q } } } },
        { product: { sku: { contains: q } } },
        { product: { translations: { some: { name: { contains: q } } } } },
      ],
    };
  },
  complete: (locale, needsReview) => ({ locale, altText: NOT_EMPTY, ...reviewFlag(needsReview) }),
  translations: (filter) => ({ translations: filter }),
  and: (list) => ({ AND: list }),
  or: (list) => ({ OR: list }),
};

const imageAdapter: Adapter = {
  async owners(ids) {
    const rows = await prisma.productImage.findMany({ where: { id: { in: ids } }, select: { id: true, productId: true } });
    return ownersMap(rows.map((row) => ({ id: row.id, owner: row.productId })));
  },
  async load(ids) {
    const images = await prisma.productImage.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        productId: true,
        url: true,
        thumbUrl: true,
        product: {
          select: {
            sku: true,
            brand: { select: { translations: { where: { locale: EN }, select: { name: true } } } },
            translations: { where: { locale: EN }, select: { name: true } },
          },
        },
        translations: { select: { locale: true, needsReview: true, altText: true } },
      },
    });
    return images.map((image) => {
      const brandName = image.product.brand ? enName(image.product.brand.translations) : null;
      return {
        id: image.id,
        parentId: image.productId,
        secondary: enName(image.product.translations) ?? image.product.sku,
        thumbUrl: image.thumbUrl ?? image.url,
        swatch: null,
        protect: brandName ? [brandName] : [],
        slugPrefix: null,
        rows: rowsOf(image.translations, (row) => ({ altText: row.altText })),
      };
    });
  },
  async upsert(db, id, locale, create, update, needsReview) {
    await db.productImageTranslation.upsert({
      where: { imageId_locale: { imageId: id, locale } },
      create: { imageId: id, locale, needsReview: needsReview ?? false, altText: req(create, "altText") },
      update: { altText: reqUp(update, "altText"), needsReview },
    });
  },
  async setReviewed(db, ids, locales) {
    const result = await db.productImageTranslation.updateMany({
      where: { imageId: { in: ids }, locale: { in: locales }, needsReview: true },
      data: { needsReview: false },
    });
    return result.count;
  },
  count: (query) => prisma.productImage.count({ where: entityWhere(imageSpec, query) }),
  async findIds(query, skip, take, desc) {
    const rows = await prisma.productImage.findMany({ where: entityWhere(imageSpec, query), select: { id: true }, orderBy: { id: desc ? "desc" : "asc" }, skip, take });
    return rows.map((row) => row.id);
  },
  async completion(user) {
    const scope: Prisma.ProductImageWhereInput = { AND: [{ product: productScope(user) }, imageApplicable] };
    const [total, rows] = await Promise.all([
      prisma.productImage.count({ where: scope }),
      prisma.productImageTranslation.groupBy({
        by: ["locale", "needsReview"],
        where: { AND: [{ altText: NOT_EMPTY }, { image: scope }] },
        _count: { _all: true },
      }),
    ]);
    return { total, groups: groupsOf(rows) };
  },
};

// --- category ------------------------------------------------------------------

const categorySpec: WhereSpec<Prisma.CategoryWhereInput, Prisma.CategoryTranslationWhereInput> = {
  scope: () => ({}),
  search: (q) => {
    const id = idFromQuery(q);
    return {
      OR: [...(id ? [{ id }] : []), { translations: { some: { name: { contains: q } } } }, { translations: { some: { slug: { contains: q } } } }],
    };
  },
  complete: (locale, needsReview) => ({ locale, name: NOT_EMPTY, slug: NOT_EMPTY, ...reviewFlag(needsReview) }),
  translations: (filter) => ({ translations: filter }),
  and: (list) => ({ AND: list }),
  or: (list) => ({ OR: list }),
};

const categoryAdapter: Adapter = {
  async owners(ids) {
    const rows = await prisma.category.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return ownersMap(rows.map((row) => ({ id: row.id, owner: null })));
  },
  async load(ids) {
    const enNameSelect = { translations: { where: { locale: EN }, select: { name: true } } } as const;
    const categories = await prisma.category.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        imageUrl: true,
        parent: { select: { ...enNameSelect, parent: { select: enNameSelect } } },
        translations: { select: { locale: true, needsReview: true, name: true, slug: true, metaTitle: true, metaDescription: true } },
      },
    });
    return categories.map((category) => {
      const path = [category.parent?.parent ? enName(category.parent.parent.translations) : null, category.parent ? enName(category.parent.translations) : null].filter(
        (name): name is string => Boolean(name),
      );
      return {
        id: category.id,
        parentId: null,
        secondary: path.length > 0 ? path.join(" › ") : null,
        thumbUrl: category.imageUrl,
        swatch: null,
        protect: [],
        slugPrefix: null,
        rows: rowsOf(category.translations, (row) => ({
          name: row.name,
          slug: row.slug,
          metaTitle: row.metaTitle,
          metaDescription: row.metaDescription,
        })),
      };
    });
  },
  async upsert(db, id, locale, create, update, needsReview) {
    await db.categoryTranslation.upsert({
      where: { categoryId_locale: { categoryId: id, locale } },
      create: {
        categoryId: id,
        locale,
        needsReview: needsReview ?? false,
        name: req(create, "name"),
        slug: req(create, "slug"),
        metaTitle: opt(create, "metaTitle"),
        metaDescription: opt(create, "metaDescription"),
      },
      update: {
        name: reqUp(update, "name"),
        slug: reqUp(update, "slug"),
        metaTitle: optUp(update, "metaTitle"),
        metaDescription: optUp(update, "metaDescription"),
        needsReview,
      },
    });
  },
  async setReviewed(db, ids, locales) {
    const result = await db.categoryTranslation.updateMany({
      where: { categoryId: { in: ids }, locale: { in: locales }, needsReview: true },
      data: { needsReview: false },
    });
    return result.count;
  },
  count: (query) => prisma.category.count({ where: entityWhere(categorySpec, query) }),
  async findIds(query, skip, take, desc) {
    const rows = await prisma.category.findMany({ where: entityWhere(categorySpec, query), select: { id: true }, orderBy: { id: desc ? "desc" : "asc" }, skip, take });
    return rows.map((row) => row.id);
  },
  async completion() {
    const [total, rows] = await Promise.all([
      prisma.category.count(),
      prisma.categoryTranslation.groupBy({ by: ["locale", "needsReview"], where: { name: NOT_EMPTY, slug: NOT_EMPTY }, _count: { _all: true } }),
    ]);
    return { total, groups: groupsOf(rows) };
  },
};

// --- brand ---------------------------------------------------------------------

const brandSpec: WhereSpec<Prisma.BrandWhereInput, Prisma.BrandTranslationWhereInput> = {
  scope: () => ({}),
  search: (q) => {
    const id = idFromQuery(q);
    return { OR: [...(id ? [{ id }] : []), { slug: { contains: q } }, { translations: { some: { name: { contains: q } } } }] };
  },
  complete: (locale, needsReview) => ({ locale, name: NOT_EMPTY, ...reviewFlag(needsReview) }),
  translations: (filter) => ({ translations: filter }),
  and: (list) => ({ AND: list }),
  or: (list) => ({ OR: list }),
};

const brandAdapter: Adapter = {
  async owners(ids) {
    const rows = await prisma.brand.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return ownersMap(rows.map((row) => ({ id: row.id, owner: null })));
  },
  async load(ids) {
    const brands = await prisma.brand.findMany({
      where: { id: { in: ids } },
      select: { id: true, slug: true, logoUrl: true, translations: { select: { locale: true, needsReview: true, name: true, description: true } } },
    });
    return brands.map((brand) => {
      const name = brand.translations.find((row) => row.locale === EN)?.name ?? null;
      return {
        id: brand.id,
        parentId: null,
        secondary: brand.slug,
        thumbUrl: brand.logoUrl,
        swatch: null,
        protect: name ? [name] : [],
        slugPrefix: null,
        rows: rowsOf(brand.translations, (row) => ({ name: row.name, description: row.description })),
      };
    });
  },
  async upsert(db, id, locale, create, update, needsReview) {
    await db.brandTranslation.upsert({
      where: { brandId_locale: { brandId: id, locale } },
      create: { brandId: id, locale, needsReview: needsReview ?? false, name: req(create, "name"), description: opt(create, "description") },
      update: { name: reqUp(update, "name"), description: optUp(update, "description"), needsReview },
    });
  },
  async setReviewed(db, ids, locales) {
    const result = await db.brandTranslation.updateMany({
      where: { brandId: { in: ids }, locale: { in: locales }, needsReview: true },
      data: { needsReview: false },
    });
    return result.count;
  },
  count: (query) => prisma.brand.count({ where: entityWhere(brandSpec, query) }),
  async findIds(query, skip, take, desc) {
    const rows = await prisma.brand.findMany({ where: entityWhere(brandSpec, query), select: { id: true }, orderBy: { id: desc ? "desc" : "asc" }, skip, take });
    return rows.map((row) => row.id);
  },
  async completion() {
    const [total, rows] = await Promise.all([
      prisma.brand.count(),
      prisma.brandTranslation.groupBy({ by: ["locale", "needsReview"], where: { name: NOT_EMPTY }, _count: { _all: true } }),
    ]);
    return { total, groups: groupsOf(rows) };
  },
};

// --- seller --------------------------------------------------------------------

const sellerSpec: WhereSpec<Prisma.SellerWhereInput, Prisma.SellerTranslationWhereInput> = {
  scope: () => ({}),
  search: (q) => {
    const id = idFromQuery(q);
    return { OR: [...(id ? [{ id }] : []), { translations: { some: { name: { contains: q } } } }] };
  },
  complete: (locale, needsReview) => ({ locale, name: NOT_EMPTY, ...reviewFlag(needsReview) }),
  translations: (filter) => ({ translations: filter }),
  and: (list) => ({ AND: list }),
  or: (list) => ({ OR: list }),
};

const sellerAdapter: Adapter = {
  async owners(ids) {
    const rows = await prisma.seller.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return ownersMap(rows.map((row) => ({ id: row.id, owner: null })));
  },
  async load(ids) {
    const sellers = await prisma.seller.findMany({
      where: { id: { in: ids } },
      select: { id: true, logoUrl: true, translations: { select: { locale: true, needsReview: true, name: true, about: true } } },
    });
    return sellers.map((seller) => {
      const name = seller.translations.find((row) => row.locale === EN)?.name ?? null;
      return {
        id: seller.id,
        parentId: null,
        secondary: null,
        thumbUrl: seller.logoUrl,
        swatch: null,
        protect: name ? [name] : [],
        slugPrefix: null,
        rows: rowsOf(seller.translations, (row) => ({ name: row.name, about: row.about })),
      };
    });
  },
  async upsert(db, id, locale, create, update, needsReview) {
    await db.sellerTranslation.upsert({
      where: { sellerId_locale: { sellerId: id, locale } },
      create: { sellerId: id, locale, needsReview: needsReview ?? false, name: req(create, "name"), about: opt(create, "about") },
      update: { name: reqUp(update, "name"), about: optUp(update, "about"), needsReview },
    });
  },
  async setReviewed(db, ids, locales) {
    const result = await db.sellerTranslation.updateMany({
      where: { sellerId: { in: ids }, locale: { in: locales }, needsReview: true },
      data: { needsReview: false },
    });
    return result.count;
  },
  count: (query) => prisma.seller.count({ where: entityWhere(sellerSpec, query) }),
  async findIds(query, skip, take, desc) {
    const rows = await prisma.seller.findMany({ where: entityWhere(sellerSpec, query), select: { id: true }, orderBy: { id: desc ? "desc" : "asc" }, skip, take });
    return rows.map((row) => row.id);
  },
  async completion() {
    const [total, rows] = await Promise.all([
      prisma.seller.count(),
      prisma.sellerTranslation.groupBy({ by: ["locale", "needsReview"], where: { name: NOT_EMPTY }, _count: { _all: true } }),
    ]);
    return { total, groups: groupsOf(rows) };
  },
};

// --- attribute -----------------------------------------------------------------

const attributeSpec: WhereSpec<Prisma.AttributeWhereInput, Prisma.AttributeTranslationWhereInput> = {
  scope: () => ({}),
  search: (q) => {
    const id = idFromQuery(q);
    return { OR: [...(id ? [{ id }] : []), { key: { contains: q } }, { translations: { some: { name: { contains: q } } } }] };
  },
  complete: (locale, needsReview) => ({ locale, name: NOT_EMPTY, ...reviewFlag(needsReview) }),
  translations: (filter) => ({ translations: filter }),
  and: (list) => ({ AND: list }),
  or: (list) => ({ OR: list }),
};

const attributeAdapter: Adapter = {
  async owners(ids) {
    const rows = await prisma.attribute.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return ownersMap(rows.map((row) => ({ id: row.id, owner: null })));
  },
  async load(ids) {
    const attributes = await prisma.attribute.findMany({
      where: { id: { in: ids } },
      select: { id: true, key: true, translations: { select: { locale: true, needsReview: true, name: true } } },
    });
    return attributes.map((attribute) => ({
      id: attribute.id,
      parentId: null,
      secondary: attribute.key,
      thumbUrl: null,
      swatch: null,
      protect: [],
      slugPrefix: null,
      rows: rowsOf(attribute.translations, (row) => ({ name: row.name })),
    }));
  },
  async upsert(db, id, locale, create, update, needsReview) {
    await db.attributeTranslation.upsert({
      where: { attributeId_locale: { attributeId: id, locale } },
      create: { attributeId: id, locale, needsReview: needsReview ?? false, name: req(create, "name") },
      update: { name: reqUp(update, "name"), needsReview },
    });
  },
  async setReviewed(db, ids, locales) {
    const result = await db.attributeTranslation.updateMany({
      where: { attributeId: { in: ids }, locale: { in: locales }, needsReview: true },
      data: { needsReview: false },
    });
    return result.count;
  },
  count: (query) => prisma.attribute.count({ where: entityWhere(attributeSpec, query) }),
  async findIds(query, skip, take, desc) {
    const rows = await prisma.attribute.findMany({ where: entityWhere(attributeSpec, query), select: { id: true }, orderBy: { id: desc ? "desc" : "asc" }, skip, take });
    return rows.map((row) => row.id);
  },
  async completion() {
    const [total, rows] = await Promise.all([
      prisma.attribute.count(),
      prisma.attributeTranslation.groupBy({ by: ["locale", "needsReview"], where: { name: NOT_EMPTY }, _count: { _all: true } }),
    ]);
    return { total, groups: groupsOf(rows) };
  },
};

// --- attributeValue --------------------------------------------------------------

const valueSpec: WhereSpec<Prisma.AttributeValueWhereInput, Prisma.AttributeValueTranslationWhereInput> = {
  scope: () => ({}),
  search: (q) => {
    const id = idFromQuery(q);
    return {
      OR: [
        ...(id ? [{ id }] : []),
        { key: { contains: q } },
        { translations: { some: { value: { contains: q } } } },
        { attribute: { key: { contains: q } } },
        { attribute: { translations: { some: { name: { contains: q } } } } },
      ],
    };
  },
  complete: (locale, needsReview) => ({ locale, value: NOT_EMPTY, ...reviewFlag(needsReview) }),
  translations: (filter) => ({ translations: filter }),
  and: (list) => ({ AND: list }),
  or: (list) => ({ OR: list }),
};

const valueAdapter: Adapter = {
  async owners(ids) {
    const rows = await prisma.attributeValue.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return ownersMap(rows.map((row) => ({ id: row.id, owner: null })));
  },
  async load(ids) {
    const values = await prisma.attributeValue.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        key: true,
        attributeId: true,
        colorHex: true,
        attribute: { select: { key: true, translations: { where: { locale: EN }, select: { name: true } } } },
        translations: { select: { locale: true, needsReview: true, value: true } },
      },
    });
    return values.map((value) => ({
      id: value.id,
      parentId: value.attributeId,
      secondary: `${enName(value.attribute.translations) ?? value.attribute.key} · ${value.key}`,
      thumbUrl: null,
      swatch: value.colorHex,
      protect: [],
      slugPrefix: null,
      rows: rowsOf(value.translations, (row) => ({ value: row.value })),
    }));
  },
  async upsert(db, id, locale, create, update, needsReview) {
    await db.attributeValueTranslation.upsert({
      where: { valueId_locale: { valueId: id, locale } },
      create: { valueId: id, locale, needsReview: needsReview ?? false, value: req(create, "value") },
      update: { value: reqUp(update, "value"), needsReview },
    });
  },
  async setReviewed(db, ids, locales) {
    const result = await db.attributeValueTranslation.updateMany({
      where: { valueId: { in: ids }, locale: { in: locales }, needsReview: true },
      data: { needsReview: false },
    });
    return result.count;
  },
  count: (query) => prisma.attributeValue.count({ where: entityWhere(valueSpec, query) }),
  async findIds(query, skip, take, desc) {
    const rows = await prisma.attributeValue.findMany({ where: entityWhere(valueSpec, query), select: { id: true }, orderBy: { id: desc ? "desc" : "asc" }, skip, take });
    return rows.map((row) => row.id);
  },
  async completion() {
    const [total, rows] = await Promise.all([
      prisma.attributeValue.count(),
      prisma.attributeValueTranslation.groupBy({ by: ["locale", "needsReview"], where: { value: NOT_EMPTY }, _count: { _all: true } }),
    ]);
    return { total, groups: groupsOf(rows) };
  },
};

// --- banner --------------------------------------------------------------------

const bannerSpec: WhereSpec<Prisma.BannerWhereInput, Prisma.BannerTranslationWhereInput> = {
  scope: () => ({}),
  search: (q) => {
    const id = idFromQuery(q);
    return { OR: [...(id ? [{ id }] : []), { translations: { some: { title: { contains: q } } } }, { translations: { some: { subtitle: { contains: q } } } }] };
  },
  complete: (locale, needsReview) => ({ locale, title: NOT_EMPTY, imageUrl: NOT_EMPTY, ...reviewFlag(needsReview) }),
  translations: (filter) => ({ translations: filter }),
  and: (list) => ({ AND: list }),
  or: (list) => ({ OR: list }),
};

const bannerAdapter: Adapter = {
  async owners(ids) {
    const rows = await prisma.banner.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return ownersMap(rows.map((row) => ({ id: row.id, owner: null })));
  },
  async load(ids) {
    const banners = await prisma.banner.findMany({
      where: { id: { in: ids } },
      select: { id: true, position: true, translations: { select: { locale: true, needsReview: true, title: true, subtitle: true, imageUrl: true } } },
    });
    return banners.map((banner) => ({
      id: banner.id,
      parentId: null,
      secondary: banner.position,
      thumbUrl: banner.translations.find((row) => row.locale === EN)?.imageUrl ?? banner.translations[0]?.imageUrl ?? null,
      swatch: null,
      protect: [],
      slugPrefix: null,
      rows: rowsOf(banner.translations, (row) => ({ title: row.title, subtitle: row.subtitle, imageUrl: row.imageUrl })),
    }));
  },
  async upsert(db, id, locale, create, update, needsReview) {
    await db.bannerTranslation.upsert({
      where: { bannerId_locale: { bannerId: id, locale } },
      create: {
        bannerId: id,
        locale,
        needsReview: needsReview ?? false,
        title: req(create, "title"),
        subtitle: opt(create, "subtitle"),
        imageUrl: req(create, "imageUrl"),
      },
      update: { title: reqUp(update, "title"), subtitle: optUp(update, "subtitle"), imageUrl: reqUp(update, "imageUrl"), needsReview },
    });
  },
  async setReviewed(db, ids, locales) {
    const result = await db.bannerTranslation.updateMany({
      where: { bannerId: { in: ids }, locale: { in: locales }, needsReview: true },
      data: { needsReview: false },
    });
    return result.count;
  },
  count: (query) => prisma.banner.count({ where: entityWhere(bannerSpec, query) }),
  async findIds(query, skip, take, desc) {
    const rows = await prisma.banner.findMany({ where: entityWhere(bannerSpec, query), select: { id: true }, orderBy: { id: desc ? "desc" : "asc" }, skip, take });
    return rows.map((row) => row.id);
  },
  async completion() {
    const [total, rows] = await Promise.all([
      prisma.banner.count(),
      prisma.bannerTranslation.groupBy({ by: ["locale", "needsReview"], where: { title: NOT_EMPTY, imageUrl: NOT_EMPTY }, _count: { _all: true } }),
    ]);
    return { total, groups: groupsOf(rows) };
  },
};

// --- pickupPoint ---------------------------------------------------------------

const pickupSpec: WhereSpec<Prisma.PickupPointWhereInput, Prisma.PickupPointTranslationWhereInput> = {
  scope: () => ({}),
  search: (q) => {
    const id = idFromQuery(q);
    return { OR: [...(id ? [{ id }] : []), { translations: { some: { name: { contains: q } } } }, { translations: { some: { address: { contains: q } } } }] };
  },
  complete: (locale, needsReview) => ({ locale, name: NOT_EMPTY, address: NOT_EMPTY, hours: NOT_EMPTY, ...reviewFlag(needsReview) }),
  translations: (filter) => ({ translations: filter }),
  and: (list) => ({ AND: list }),
  or: (list) => ({ OR: list }),
};

const pickupAdapter: Adapter = {
  async owners(ids) {
    const rows = await prisma.pickupPoint.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return ownersMap(rows.map((row) => ({ id: row.id, owner: null })));
  },
  async load(ids) {
    const points = await prisma.pickupPoint.findMany({
      where: { id: { in: ids } },
      select: { id: true, translations: { select: { locale: true, needsReview: true, name: true, address: true, hours: true } } },
    });
    return points.map((point) => ({
      id: point.id,
      parentId: null,
      secondary: point.translations.find((row) => row.locale === EN)?.address ?? null,
      thumbUrl: null,
      swatch: null,
      protect: [],
      slugPrefix: null,
      rows: rowsOf(point.translations, (row) => ({ name: row.name, address: row.address, hours: row.hours })),
    }));
  },
  async upsert(db, id, locale, create, update, needsReview) {
    await db.pickupPointTranslation.upsert({
      where: { pickupPointId_locale: { pickupPointId: id, locale } },
      create: {
        pickupPointId: id,
        locale,
        needsReview: needsReview ?? false,
        name: req(create, "name"),
        address: req(create, "address"),
        hours: req(create, "hours"),
      },
      update: { name: reqUp(update, "name"), address: reqUp(update, "address"), hours: reqUp(update, "hours"), needsReview },
    });
  },
  async setReviewed(db, ids, locales) {
    const result = await db.pickupPointTranslation.updateMany({
      where: { pickupPointId: { in: ids }, locale: { in: locales }, needsReview: true },
      data: { needsReview: false },
    });
    return result.count;
  },
  count: (query) => prisma.pickupPoint.count({ where: entityWhere(pickupSpec, query) }),
  async findIds(query, skip, take, desc) {
    const rows = await prisma.pickupPoint.findMany({ where: entityWhere(pickupSpec, query), select: { id: true }, orderBy: { id: desc ? "desc" : "asc" }, skip, take });
    return rows.map((row) => row.id);
  },
  async completion() {
    const [total, rows] = await Promise.all([
      prisma.pickupPoint.count(),
      prisma.pickupPointTranslation.groupBy({
        by: ["locale", "needsReview"],
        where: { name: NOT_EMPTY, address: NOT_EMPTY, hours: NOT_EMPTY },
        _count: { _all: true },
      }),
    ]);
    return { total, groups: groupsOf(rows) };
  },
};

// --- store (StoreProfile singleton: store name per locale; edited on admin Settings) ---

const storeSpec: WhereSpec<Prisma.StoreProfileWhereInput, Prisma.StoreProfileTranslationWhereInput> = {
  scope: () => ({}),
  search: (q) => {
    const id = idFromQuery(q);
    return { OR: [...(id ? [{ id }] : []), { translations: { some: { storeName: { contains: q } } } }] };
  },
  complete: (locale, needsReview) => ({ locale, storeName: NOT_EMPTY, ...reviewFlag(needsReview) }),
  translations: (filter) => ({ translations: filter }),
  and: (list) => ({ AND: list }),
  or: (list) => ({ OR: list }),
};

const storeAdapter: Adapter = {
  async owners(ids) {
    const rows = await prisma.storeProfile.findMany({ where: { id: { in: ids } }, select: { id: true } });
    return ownersMap(rows.map((row) => ({ id: row.id, owner: null })));
  },
  async load(ids) {
    const profiles = await prisma.storeProfile.findMany({
      where: { id: { in: ids } },
      select: { id: true, translations: { select: { locale: true, needsReview: true, storeName: true } } },
    });
    return profiles.map((profile) => ({
      id: profile.id,
      parentId: null,
      secondary: null,
      thumbUrl: null,
      swatch: null,
      // The store name itself is what gets translated: nothing to protect.
      protect: [],
      slugPrefix: null,
      rows: rowsOf(profile.translations, (row) => ({ storeName: row.storeName })),
    }));
  },
  async upsert(db, id, locale, create, update, needsReview) {
    await db.storeProfileTranslation.upsert({
      where: { storeProfileId_locale: { storeProfileId: id, locale } },
      create: { storeProfileId: id, locale, needsReview: needsReview ?? false, storeName: req(create, "storeName") },
      update: { storeName: reqUp(update, "storeName"), needsReview },
    });
  },
  async setReviewed(db, ids, locales) {
    const result = await db.storeProfileTranslation.updateMany({
      where: { storeProfileId: { in: ids }, locale: { in: locales }, needsReview: true },
      data: { needsReview: false },
    });
    return result.count;
  },
  count: (query) => prisma.storeProfile.count({ where: entityWhere(storeSpec, query) }),
  async findIds(query, skip, take, desc) {
    const rows = await prisma.storeProfile.findMany({ where: entityWhere(storeSpec, query), select: { id: true }, orderBy: { id: desc ? "desc" : "asc" }, skip, take });
    return rows.map((row) => row.id);
  },
  async completion() {
    const [total, rows] = await Promise.all([
      prisma.storeProfile.count(),
      prisma.storeProfileTranslation.groupBy({ by: ["locale", "needsReview"], where: { storeName: NOT_EMPTY }, _count: { _all: true } }),
    ]);
    return { total, groups: groupsOf(rows) };
  },
};

const ADAPTERS: Record<TranslatableType, Adapter> = {
  product: productAdapter,
  productImage: imageAdapter,
  category: categoryAdapter,
  brand: brandAdapter,
  seller: sellerAdapter,
  attribute: attributeAdapter,
  attributeValue: valueAdapter,
  banner: bannerAdapter,
  pickupPoint: pickupAdapter,
  store: storeAdapter,
};

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------

/**
 * Throws unless `user` may translate every entity in `ids` of `type`:
 * admin-only types → AdminAccessError("forbidden") for sellers (before revealing whether
 * the ids exist); unknown ids → AdminAccessError("not_found"); seller-scoped types →
 * assertProductsAccess on the owning products.
 */
export async function assertTranslationAccess(user: StaffUser, type: TranslatableType, ids: readonly number[]): Promise<void> {
  const unique = [...new Set(ids)];
  const def = getEntityDef(type);
  if (def.scope === "admin" && !isAdmin(user)) {
    throw new AdminAccessError("forbidden", `user ${user.id} (seller ${user.sellerId ?? "none"}) → ${type} translations`);
  }
  if (unique.length === 0) return;
  if (!unique.every((id) => Number.isSafeInteger(id) && id > 0)) throw new AdminAccessError("not_found", `invalid ${type} id`);
  const owners = await ADAPTERS[type].owners(unique);
  if (owners.size !== unique.length) throw new AdminAccessError("not_found", `${type} ${unique.filter((id) => !owners.has(id)).join(",")} does not exist`);
  if (def.scope === "seller") {
    const productIds = [...owners.values()].filter((id): id is number => id !== null);
    await assertProductsAccess(user, productIds);
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const isFilled = (value: string | null | undefined): value is string => typeof value === "string" && value.trim() !== "";

function rowMap(record: EntityRecord): Partial<Record<LocaleCode, RowRecord>> {
  const rows: Partial<Record<LocaleCode, RowRecord>> = {};
  for (const row of record.rows) rows[row.locale] = row;
  return rows;
}

function statesOf(record: EntityRecord): Partial<Record<LocaleCode, TranslationRowState>> {
  return rowMap(record);
}

function labelOf(type: TranslatableType, record: EntityRecord): string | null {
  const field = getEntityDef(type).labelField;
  const en = record.rows.find((row) => row.locale === SOURCE_LOCALE)?.values[field];
  if (isFilled(en)) return en;
  for (const row of record.rows) if (isFilled(row.values[field])) return row.values[field] ?? null;
  return null;
}

/** Every registry field present (null when empty). */
function fullValues(type: TranslatableType, values: TranslationValues | undefined): TranslationValues {
  const out: TranslationValues = {};
  for (const field of getEntityDef(type).fields) {
    const value = values?.[field.name];
    out[field.name] = isFilled(value) ? value : null;
  }
  return out;
}

function isApplicable(type: TranslatableType, record: EntityRecord): boolean {
  if (getEntityDef(type).conditional !== "sourceRequired") return true;
  return translationStatusOf(type, rowMap(record)[SOURCE_LOCALE]) !== "missing";
}

async function loadOne(type: TranslatableType, id: number, full: boolean): Promise<EntityRecord> {
  const [record] = await ADAPTERS[type].load([id], full);
  if (!record) throw new AdminAccessError("not_found", `${type} ${id} does not exist`);
  return record;
}

/** Strips control characters; single-line kinds also lose line breaks. */
function cleanText(field: TranslationFieldDef, value: string): string {
  if (field.kind === "longText") {
    return value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  }
  return value.replace(/[\r\n\t]+/g, " ").replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

const URL_PATTERN = /^(?:https?:\/\/[^\s<>"'`\\]+|\/(?!\/)[^\s<>"'`\\]*)$/;

/** True when `slug` equals the slug generated from `name` (optionally with a "-n" suffix). */
async function isDerivedSlug(slug: string, name: string | null, locale: LocaleCode, prefix: string | null): Promise<boolean> {
  if (!isFilled(name)) return false;
  const base = await slugBase(name, locale, prefix);
  if (!base) return false;
  return slug === base || new RegExp(`^${base}-\\d+$`).test(slug);
}

async function slugBase(text: string, locale: LocaleCode, prefix: string | null): Promise<string> {
  const base = await slugify(text, locale);
  if (!base || !prefix || base === prefix || base.startsWith(`${prefix}-`)) return base;
  return truncateSlug(`${prefix}-${base}`);
}

function wrapTranslatorError(error: unknown): never {
  if (error instanceof TranslatorError) throw new TranslationError("translator_failed", error.message);
  throw error;
}

const isUniqueViolation = (error: unknown): boolean => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

// ---------------------------------------------------------------------------
// Slugs
// ---------------------------------------------------------------------------

/**
 * Returns `slug`, or `slug-2`, `slug-3`, … — the first value no OTHER product / category
 * uses in `locale` (`excludeId` is the product / category id being edited, whose own
 * row may keep its slug). An empty slug becomes "item". Pass `db` inside a transaction.
 */
export async function ensureUniqueSlug(
  kind: "product" | "category",
  locale: LocaleCode,
  slug: string,
  excludeId?: number | null,
  db: Db = prisma,
): Promise<string> {
  const base = truncateSlug(slug) || "item";
  const dbLocale = toDbLocale(locale);
  const exclude = excludeId ?? undefined;
  const takenWith = async (prefix: string): Promise<Set<string>> => {
    const rows =
      kind === "product"
        ? await db.productTranslation.findMany({
            where: { locale: dbLocale, slug: { startsWith: prefix }, ...(exclude ? { NOT: { productId: exclude } } : {}) },
            select: { slug: true },
          })
        : await db.categoryTranslation.findMany({
            where: { locale: dbLocale, slug: { startsWith: prefix }, ...(exclude ? { NOT: { categoryId: exclude } } : {}) },
            select: { slug: true },
          });
    return new Set(rows.map((row) => row.slug.toLowerCase()));
  };
  let queried = base;
  let taken = await takenWith(base);
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100_000; n++) {
    const candidate = withSlugSuffix(base, n);
    const head = candidate.slice(0, candidate.lastIndexOf("-"));
    if (!head.startsWith(queried)) {
      // The base had to be shortened to fit the suffix: look at the shorter prefix.
      queried = head;
      taken = await takenWith(head);
    }
    if (!taken.has(candidate)) return candidate;
  }
  throw new TranslationError("conflict", `no free slug for ${base}`);
}

export interface GenerateSlugOptions {
  /** Product / category being edited (its own rows do not count as collisions). */
  excludeId?: number | null;
  /** Prepended when the slugified text does not start with it (products: the brand slug). */
  prefix?: string | null;
  /** Used when `text` slugifies to "" (e.g. the English slug). */
  fallback?: string | null;
  db?: Db;
}

/** slugify(text, locale) (+ prefix / fallback) made unique with ensureUniqueSlug. */
export async function generateSlug(kind: "product" | "category", locale: LocaleCode, text: string, options: GenerateSlugOptions = {}): Promise<string> {
  let base = await slugBase(text, locale, options.prefix ?? null);
  if (!base && options.fallback) base = truncateSlug(await normalizeSlugInput(options.fallback, locale));
  return ensureUniqueSlug(kind, locale, base, options.excludeId, options.db);
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * Status of every locale of one entity (for TranslationTabs). Does NOT check access —
 * call it only for an entity the caller has already authorised (or use
 * getEntityTranslations / the server action). Throws AdminAccessError("not_found").
 */
export async function getEntityTranslationStatuses(type: TranslatableType, id: number): Promise<Record<LocaleCode, TranslationStatus>> {
  const record = await loadOne(type, id, false);
  return statusesOf(type, statesOf(record));
}

/** Every locale's values and status of one entity (access-checked). */
export async function getEntityTranslations(user: StaffUser, type: TranslatableType, id: number): Promise<EntityTranslations> {
  await assertTranslationAccess(user, type, [id]);
  const record = await loadOne(type, id, true);
  return toEntityTranslations(type, record);
}

function toEntityTranslations(type: TranslatableType, record: EntityRecord): EntityTranslations {
  const rows = rowMap(record);
  const statuses = statusesOf(type, rows);
  const locales = {} as Record<LocaleCode, EntityTranslationLocale>;
  for (const locale of LOCALE_CODES) {
    const row = rows[locale];
    locales[locale] = {
      locale,
      exists: Boolean(row),
      needsReview: row?.needsReview ?? false,
      status: statuses[locale],
      values: fullValues(type, row?.values),
    };
  }
  return {
    type,
    id: record.id,
    parentId: record.parentId,
    label: labelOf(type, record),
    secondary: record.secondary,
    thumbUrl: record.thumbUrl,
    swatch: record.swatch,
    editHref: entityEditHref(type, record.id, record.parentId),
    applicable: isApplicable(type, record),
    statuses,
    locales,
  };
}

// ---------------------------------------------------------------------------
// Machine translation
// ---------------------------------------------------------------------------

interface LocalePlan {
  locale: LocaleCode;
  target: RowRecord | undefined;
  /** Fields machine-translated from English. */
  translate: TranslationFieldDef[];
  /** Fields copied verbatim from English. */
  copy: TranslationFieldDef[];
  /** Slug fields to (re)generate. */
  slugs: TranslationFieldDef[];
}

function targetLocales(mode: TranslateMode, rows: Partial<Record<LocaleCode, RowRecord>>, only?: readonly LocaleCode[]): LocaleCode[] {
  const allowed = only && only.length > 0 ? TARGET_LOCALES.filter((locale) => only.includes(locale)) : [...TARGET_LOCALES];
  if (mode === "missing" || mode === "all") return allowed;
  if (mode === "needsReview") return allowed.filter((locale) => rows[locale]?.needsReview === true);
  const wanted = new Set(mode);
  return allowed.filter((locale) => wanted.has(locale));
}

async function planLocale(
  type: TranslatableType,
  record: EntityRecord,
  source: RowRecord,
  locale: LocaleCode,
  target: RowRecord | undefined,
  overwrite: boolean,
): Promise<LocalePlan> {
  const plan: LocalePlan = { locale, target, translate: [], copy: [], slugs: [] };
  const fields = getEntityDef(type).fields;
  for (const field of fields) {
    if (field.fill === "slug") continue;
    if (!isFilled(source.values[field.name])) continue;
    // Copied fields (brand / shop names, banner images) only fill gaps: copying English
    // again can never improve a value someone localised by hand.
    const keep = field.fill === "copy" || !overwrite;
    if (keep && isFilled(target?.values[field.name])) continue;
    (field.fill === "copy" ? plan.copy : plan.translate).push(field);
  }
  for (const field of fields) {
    if (field.fill !== "slug") continue;
    const current = target?.values[field.name];
    if (!isFilled(current)) {
      plan.slugs.push(field);
      continue;
    }
    const from = field.from;
    const renamed = from !== undefined && [...plan.translate, ...plan.copy].some((f) => f.name === from);
    if (renamed && target?.needsReview && (await isDerivedSlug(current, target.values[from] ?? null, locale, record.slugPrefix))) {
      plan.slugs.push(field);
    }
  }
  return plan;
}

const isEmptyPlan = (plan: LocalePlan): boolean => plan.translate.length + plan.copy.length + plan.slugs.length === 0;

/**
 * Machine-translates one entity from English (see TranslateMode) and stores the result
 * with needsReview = true. Uses getTranslator() unless `options.translator` is given.
 * Throws AdminAccessError (access), TranslationError("invalid_state") when there is no
 * complete English row, TranslationError("translator_failed") when the provider fails
 * (nothing is written then).
 */
export async function translateEntity(
  user: StaffUser,
  type: TranslatableType,
  id: number,
  mode: TranslateMode,
  options: TranslateEntityOptions = {},
): Promise<TranslateEntityResult> {
  await assertTranslationAccess(user, type, [id]);
  return translateUnchecked(user, type, id, mode, options.translator ?? getTranslator(), options.locales);
}

/** Values of `keys` for the audit log (long texts shortened). */
function auditValues(values: TranslationValues | undefined, keys: readonly string[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const key of keys) out[key] = compactText(values?.[key] ?? null);
  return out;
}

async function translateUnchecked(
  user: StaffUser,
  type: TranslatableType,
  id: number,
  mode: TranslateMode,
  translator: Translator,
  only?: readonly LocaleCode[],
): Promise<TranslateEntityResult> {
  const def = getEntityDef(type);
  const record = await loadOne(type, id, true);
  const rows = rowMap(record);
  const source = rows[SOURCE_LOCALE];
  if (!source || translationStatusOf(type, source) === "missing") {
    throw new TranslationError("invalid_state", `${type} ${id} has no complete English row`);
  }

  const overwrite = mode !== "missing";
  const selected = targetLocales(mode, rows, only);
  const plans: LocalePlan[] = [];
  for (const locale of selected) {
    const plan = await planLocale(type, record, source, locale, rows[locale], overwrite);
    if (!isEmptyPlan(plan)) plans.push(plan);
  }

  // Machine translation first (network), then one transaction for every write.
  // The English store name stays verbatim inside other texts (not when the store name itself is translated).
  const protect = type === "store" ? record.protect : [(await loadStoreNames()).en, ...record.protect];
  const translatedTexts = new Map<LocaleCode, string[]>();
  try {
    await Promise.all(
      plans.map(async (plan) => {
        if (plan.translate.length === 0) return;
        const texts = plan.translate.map((field) => source.values[field.name] ?? "");
        translatedTexts.set(plan.locale, await translator.translate(texts, plan.locale, { protect }));
      }),
    );
  } catch (error) {
    wrapTranslatorError(error);
  }

  const written: TranslatedLocale[] = [];
  for (let attempt = 0; ; attempt++) {
    written.length = 0;
    try {
      await prisma.$transaction(async (tx) => {
        for (const plan of plans) {
          const update: TranslationValues = {};
          const texts = translatedTexts.get(plan.locale) ?? [];
          plan.translate.forEach((field, index) => {
            update[field.name] = cleanText(field, texts[index] ?? "").slice(0, field.maxLength) || (source.values[field.name] ?? "");
          });
          for (const field of plan.copy) update[field.name] = source.values[field.name] ?? null;
          for (const field of plan.slugs) {
            const fromValue = field.from ? (update[field.from] ?? plan.target?.values[field.from] ?? source.values[field.from]) : null;
            update[field.name] = await generateSlug(def.slugKind ?? "product", plan.locale, fromValue ?? "", {
              excludeId: id,
              prefix: record.slugPrefix,
              fallback: source.values[field.name],
              db: tx,
            });
          }
          const values: TranslationValues = { ...(plan.target?.values ?? {}), ...update };
          await ADAPTERS[type].upsert(tx, id, toDbLocale(plan.locale), values, update, true);
          written.push({ locale: plan.locale, created: !plan.target, fields: Object.keys(update), values: fullValues(type, values) });
        }
        // Audit: one entry for the entity, the machine-written fields per locale (rows are left needing review).
        const auditBefore: Record<string, Record<string, unknown> | null> = {};
        const auditAfter: Record<string, Record<string, unknown> | null> = {};
        for (const entry of written) {
          const plan = plans.find((candidate) => candidate.locale === entry.locale);
          auditBefore[entry.locale] = plan?.target ? { ...auditValues(plan.target.values, entry.fields), needsReview: plan.target.needsReview } : null;
          auditAfter[entry.locale] = { ...auditValues(entry.values, entry.fields), needsReview: true };
        }
        const diff = keyedDiff(auditBefore, auditAfter);
        if (!isEmptyDiff(diff)) {
          await writeAdminLog(tx, user, { action: "translation.translate", entity: auditEntityOfTranslatable(type), entityId: id, ...diff });
        }
      });
      break;
    } catch (error) {
      // Two writers picked the same slug at once: compute the slugs again.
      if (isUniqueViolation(error) && attempt < 2) continue;
      throw error;
    }
  }

  const after = await loadOne(type, id, false);
  const done = new Set(written.map((entry) => entry.locale));
  return {
    translated: written.map((entry) => ({ ...entry })),
    skipped: TARGET_LOCALES.filter((locale) => !done.has(locale)),
    statuses: statusesOf(type, statesOf(after)),
    provider: translator.id,
  };
}

// ---------------------------------------------------------------------------
// Manual edits and review
// ---------------------------------------------------------------------------

/**
 * Saves an inline edit of one locale. `fields` holds only the fields to change (unknown
 * names are a validation error); "" / null clears an optional field. A slug is
 * normalised (typed text is slugified with the locale's rules) and must be free in that
 * locale (conflict otherwise). Creating a row requires every required field — except
 * the slug, which is generated from the name when not given.
 * needsReview: an existing row keeps its flag (only markReviewed clears it, or
 * `options.markReviewed`); a row created here by a person starts reviewed (false).
 */
export async function updateTranslation(
  user: StaffUser,
  type: TranslatableType,
  id: number,
  locale: LocaleCode,
  fields: Record<string, unknown>,
  options: { markReviewed?: boolean } = {},
): Promise<UpdateTranslationResult> {
  await assertTranslationAccess(user, type, [id]);
  const def = getEntityDef(type);
  const fieldErrors: Record<string, string> = {};
  const update: TranslationValues = {};
  const byName = new Map(def.fields.map((field) => [field.name, field]));

  for (const [name, raw] of Object.entries(fields)) {
    const field = byName.get(name);
    if (!field) {
      fieldErrors[name] = formError("invalid");
      continue;
    }
    if (raw !== null && raw !== undefined && typeof raw !== "string") {
      fieldErrors[name] = formError("invalid");
      continue;
    }
    if (raw === undefined) continue;
    const value = raw === null ? "" : cleanText(field, raw);
    if (value.length > field.maxLength) {
      fieldErrors[name] = formError("tooLong", { max: field.maxLength });
      continue;
    }
    if (field.kind === "image" && value !== "" && !URL_PATTERN.test(value)) {
      fieldErrors[name] = formError("url");
      continue;
    }
    // The store name follows the Settings form's rule (a letter or digit, control characters removed).
    if (type === "store" && !storeNameField.safeParse(value).success) {
      fieldErrors[name] = formError("invalid");
      continue;
    }
    update[name] = value === "" ? null : value;
  }

  const record = await loadOne(type, id, true);
  const rows = rowMap(record);
  const existing = rows[locale];
  // Image fields (banners) follow the banner editor's rule (saveBannerAs): the URL must already be
  // stored on one of this entity's rows or be an upload of this entity — never any other host or path.
  for (const field of def.fields) {
    const url = update[field.name];
    if (field.kind !== "image" || typeof url !== "string" || fieldErrors[field.name]) continue;
    const known = Object.values(rows).some((row) => row?.values[field.name] === url);
    if (!known && !(type === "banner" && isUploadUrlForEntity(url, "banner", id))) fieldErrors[field.name] = formError("url");
  }
  const merged: TranslationValues = { ...fullValues(type, existing?.values), ...update };

  for (const field of def.fields) {
    if (field.kind !== "slug" || fieldErrors[field.name]) continue;
    const typed = update[field.name];
    if (has(update, field.name) && isFilled(typed)) {
      const normalized = await normalizeSlugInput(typed, locale);
      if (!isValidSlug(normalized)) {
        fieldErrors[field.name] = formError("slug");
        continue;
      }
      const free = await ensureUniqueSlug(def.slugKind ?? "product", locale, normalized, id);
      if (free !== normalized) {
        throw new TranslationError("conflict", `slug ${normalized} is taken in ${locale}`, { [field.name]: formError("slugTaken") });
      }
      update[field.name] = normalized;
      merged[field.name] = normalized;
    } else if (!isFilled(merged[field.name]) && field.from && isFilled(merged[field.from])) {
      // No slug yet (new row, or cleared): generate it from the name.
      const generated = await generateSlug(def.slugKind ?? "product", locale, merged[field.from] ?? "", {
        excludeId: id,
        prefix: record.slugPrefix,
        fallback: rowMap(record)[SOURCE_LOCALE]?.values[field.name] ?? null,
      });
      update[field.name] = generated;
      merged[field.name] = generated;
    }
  }

  for (const field of def.fields) {
    if (!field.required || fieldErrors[field.name]) continue;
    const touched = has(update, field.name);
    if ((touched || !existing) && !isFilled(merged[field.name])) fieldErrors[field.name] = formError("required");
  }
  if (Object.keys(fieldErrors).length > 0) throw new TranslationError("validation", `invalid ${type} translation`, fieldErrors);

  const needsReview = options.markReviewed ? false : existing ? undefined : false;
  if (Object.keys(update).length > 0 || needsReview !== undefined) {
    // Audit: the changed fields of this locale (and the review flag when it changes).
    const keys = Object.keys(update);
    const reviewChange = needsReview !== undefined && (!existing || existing.needsReview !== needsReview);
    const diff = keyedDiff(
      { [locale]: existing ? { ...auditValues(existing.values, keys), ...(reviewChange ? { needsReview: existing.needsReview } : {}) } : null },
      { [locale]: { ...auditValues(merged, keys), ...(reviewChange ? { needsReview } : {}) } },
    );
    try {
      await prisma.$transaction(async (tx) => {
        await ADAPTERS[type].upsert(tx, id, toDbLocale(locale), merged, update, needsReview);
        if (!isEmptyDiff(diff)) {
          await writeAdminLog(tx, user, { action: "translation.update", entity: auditEntityOfTranslatable(type), entityId: id, ...diff });
        }
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new TranslationError("conflict", `slug taken in ${locale}`, { slug: formError("slugTaken") });
      }
      throw error;
    }
  }

  const after = await loadOne(type, id, true);
  const row = rowMap(after)[locale];
  const statuses = statusesOf(type, statesOf(after));
  return {
    created: !existing,
    needsReview: row?.needsReview ?? false,
    status: statuses[locale],
    values: fullValues(type, row?.values),
    statuses,
  };
}

function reviewLocales(locales?: readonly LocaleCode[] | null): Locale[] {
  const list = locales && locales.length > 0 ? LOCALE_CODES.filter((code) => locales.includes(code)) : [...LOCALE_CODES];
  return list.map(toDbLocale);
}

/** needsReview = false for the entity's rows in `locales` (default: every locale). Returns the new statuses. */
export async function markReviewed(
  user: StaffUser,
  type: TranslatableType,
  id: number,
  locales?: readonly LocaleCode[] | null,
): Promise<{ updated: number; statuses: Record<LocaleCode, TranslationStatus> }> {
  await assertTranslationAccess(user, type, [id]);
  const dbLocales = reviewLocales(locales);
  const records = await ADAPTERS[type].load([id], false);
  const updated = await prisma.$transaction(async (tx) => {
    const count = await ADAPTERS[type].setReviewed(tx, [id], dbLocales);
    if (count > 0) await writeAdminLogs(tx, user, reviewEntries(type, records, dbLocales));
    return count;
  });
  return { updated, statuses: await getEntityTranslationStatuses(type, id) };
}

/** "translation.review" entries: per entity, the locales whose row was waiting for review. */
function reviewEntries(type: TranslatableType, records: readonly EntityRecord[], dbLocales: readonly Locale[]): AdminLogEntry[] {
  const entries: AdminLogEntry[] = [];
  for (const record of records) {
    const pending = record.rows.filter((row) => row.needsReview && dbLocales.includes(toDbLocale(row.locale)));
    if (pending.length === 0) continue;
    entries.push({
      action: "translation.review",
      entity: auditEntityOfTranslatable(type),
      entityId: record.id,
      before: Object.fromEntries(pending.map((row) => [row.locale, { needsReview: true }])),
      after: Object.fromEntries(pending.map((row) => [row.locale, { needsReview: false }])),
    });
  }
  return entries;
}

function groupRefs(refs: readonly TranslatableRef[]): Map<TranslatableType, number[]> {
  const groups = new Map<TranslatableType, number[]>();
  for (const ref of refs) {
    const list = groups.get(ref.type) ?? [];
    if (!list.includes(ref.id)) list.push(ref.id);
    groups.set(ref.type, list);
  }
  return groups;
}

/** Bulk markReviewed. Every ref is access-checked first; one forbidden ref refuses the whole batch. */
export async function markReviewedMany(
  user: StaffUser,
  refs: readonly TranslatableRef[],
  locales?: readonly LocaleCode[] | null,
): Promise<{ updated: number }> {
  const groups = groupRefs(refs);
  for (const [type, ids] of groups) await assertTranslationAccess(user, type, ids);
  const dbLocales = reviewLocales(locales);
  const records = new Map<TranslatableType, EntityRecord[]>();
  for (const [type, ids] of groups) records.set(type, await ADAPTERS[type].load(ids, false));
  const updated = await prisma.$transaction(async (tx) => {
    let total = 0;
    for (const [type, ids] of groups) {
      const count = await ADAPTERS[type].setReviewed(tx, ids, dbLocales);
      if (count > 0) await writeAdminLogs(tx, user, reviewEntries(type, records.get(type) ?? [], dbLocales));
      total += count;
    }
    return total;
  });
  return { updated };
}

export interface TranslateManyResult {
  /** Entities that got at least one locale written. */
  entities: number;
  /** (entity, locale) rows written. */
  rows: number;
  /** Entities that failed (no English source, …); the others are kept. */
  failed: { key: string; error: TranslationErrorCode }[];
  provider: Translator["id"];
}

/**
 * Bulk translateEntity (sequential). Every ref is access-checked first; one forbidden ref
 * refuses the whole batch. Per-entity failures (no English source) are reported, a
 * translator failure stops the batch (TranslationError("translator_failed")).
 */
export async function translateMany(
  user: StaffUser,
  refs: readonly TranslatableRef[],
  mode: TranslateMode,
  options: TranslateEntityOptions = {},
): Promise<TranslateManyResult> {
  const groups = groupRefs(refs);
  for (const [type, ids] of groups) await assertTranslationAccess(user, type, ids);
  const translator = options.translator ?? getTranslator();
  const result: TranslateManyResult = { entities: 0, rows: 0, failed: [], provider: translator.id };
  for (const [type, ids] of groups) {
    for (const id of ids) {
      try {
        const done = await translateUnchecked(user, type, id, mode, translator, options.locales);
        if (done.translated.length > 0) result.entities += 1;
        result.rows += done.translated.length;
      } catch (error) {
        if (error instanceof TranslationError && error.code !== "translator_failed") {
          result.failed.push({ key: formatEntityKey({ type, id }), error: error.code });
          continue;
        }
        throw error;
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Lists and completion
// ---------------------------------------------------------------------------

function statusQuery(filter: TranslationIssueFilter): EntityQuery["status"] {
  const locales = (filter.locale ? [filter.locale] : [...LOCALE_CODES]).map(toDbLocale);
  const status = filter.status ?? "issues";
  switch (status) {
    case "all":
      return null;
    case "missing":
    case "needsReview":
      return { combine: "or", conditions: locales.map((locale) => ({ locale, status })) };
    case "translated":
      return { combine: "and", conditions: locales.map((locale) => ({ locale, status: "translated" as const })) };
    case "issues":
      return {
        combine: "or",
        conditions: locales.flatMap((locale) => [
          { locale, status: "missing" as const },
          { locale, status: "needsReview" as const },
        ]),
      };
  }
}

function toIssueRow(type: TranslatableType, record: EntityRecord, focus: LocaleCode | null): TranslationIssueRow {
  const rows = rowMap(record);
  const statuses = statusesOf(type, rows);
  const source: TranslationValues = {};
  for (const field of getEntityDef(type).fields) {
    if (type === "product" && field.name === "description") continue;
    const value = rows[SOURCE_LOCALE]?.values[field.name];
    source[field.name] = isFilled(value) ? value : null;
  }
  const focusRow = focus ? rows[focus] : undefined;
  const target = focus
    ? {
        locale: focus,
        exists: Boolean(focusRow),
        needsReview: focusRow?.needsReview ?? false,
        values: Object.fromEntries(Object.keys(source).map((name) => [name, isFilled(focusRow?.values[name]) ? (focusRow?.values[name] ?? null) : null])),
      }
    : null;
  return {
    key: formatEntityKey({ type, id: record.id }),
    type,
    id: record.id,
    parentId: record.parentId,
    label: labelOf(type, record),
    secondary: record.secondary,
    thumbUrl: record.thumbUrl,
    swatch: record.swatch,
    editHref: entityEditHref(type, record.id, record.parentId),
    statuses,
    issueLocales: LOCALE_CODES.filter((locale) => statuses[locale] !== "translated"),
    source,
    target,
  };
}

/**
 * Entities across every type the user may translate (sellers: products and product
 * images of their own products) filtered by status / locale / search, paginated in
 * registry type order. A type filter the role may not use throws AdminAccessError("forbidden").
 */
export async function listTranslationIssues(user: StaffUser, filter: TranslationIssueFilter = {}): Promise<TranslationIssuePage> {
  const allowed = translatableTypesFor(user.role);
  if (filter.type && !allowed.includes(filter.type)) {
    throw new AdminAccessError("forbidden", `user ${user.id} (${user.role}) → ${filter.type} translations`);
  }
  const types = filter.type ? [filter.type] : allowed;
  const query: EntityQuery = { user, status: statusQuery(filter), q: (filter.q ?? "").trim().slice(0, 100) };
  const desc = (filter.sort ?? "newest") === "newest";
  const pageSize = Math.min(Math.max(1, Math.trunc(filter.pageSize ?? 20)), 100);

  const counts = await Promise.all(types.map((type) => ADAPTERS[type].count(query)));
  const total = counts.reduce((sum, n) => sum + n, 0);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.trunc(filter.page ?? 1)), pageCount);

  const slices: { type: TranslatableType; skip: number; take: number }[] = [];
  let skip = (page - 1) * pageSize;
  let take = pageSize;
  types.forEach((type, index) => {
    if (take === 0) return;
    const count = counts[index];
    if (skip >= count) {
      skip -= count;
      return;
    }
    const n = Math.min(take, count - skip);
    slices.push({ type, skip, take: n });
    take -= n;
    skip = 0;
  });

  const focus = filter.locale ?? null;
  const chunks = await Promise.all(
    slices.map(async (slice) => {
      const adapter = ADAPTERS[slice.type];
      const ids = await adapter.findIds(query, slice.skip, slice.take, desc);
      const records = new Map((await adapter.load(ids, false)).map((record) => [record.id, record]));
      return ids.flatMap((id) => {
        const record = records.get(id);
        return record ? [toIssueRow(slice.type, record, focus)] : [];
      });
    }),
  );

  const countsByType: Partial<Record<TranslatableType, number>> = {};
  types.forEach((type, index) => {
    countsByType[type] = counts[index];
  });
  return { rows: chunks.flat(), total, page, pageSize, pageCount, countsByType };
}

/**
 * Per-locale completion over everything the user may translate (sellers: their products
 * and product images). An entity counts as translated in a locale when its row is
 * complete and reviewed; complete but unreviewed rows count as needsReview; the rest
 * is missing. Product images only count when they have English alt text.
 */
export async function translationCompletion(user: StaffUser): Promise<TranslationCompletion> {
  const types = translatableTypesFor(user.role);
  const results = await Promise.all(types.map((type) => ADAPTERS[type].completion(user)));

  const perLocale = new Map<LocaleCode, { total: number; translated: number; needsReview: number }>();
  for (const locale of LOCALE_CODES) perLocale.set(locale, { total: 0, translated: 0, needsReview: 0 });
  const byType: TypeCompletion[] = [];
  let totalEntities = 0;

  types.forEach((type, index) => {
    const { total, groups } = results[index];
    totalEntities += total;
    const typeStats: TypeCompletion = { type, total, missing: 0, needsReview: 0 };
    for (const locale of LOCALE_CODES) {
      const dbLocale = toDbLocale(locale);
      const reviewed = groups.find((g) => g.locale === dbLocale && !g.needsReview)?.count ?? 0;
      const pending = groups.find((g) => g.locale === dbLocale && g.needsReview)?.count ?? 0;
      const entry = perLocale.get(locale);
      if (!entry) continue;
      entry.total += total;
      entry.translated += Math.min(reviewed, total);
      entry.needsReview += Math.min(pending, Math.max(0, total - reviewed));
      if (locale !== SOURCE_LOCALE) {
        typeStats.needsReview += Math.min(pending, Math.max(0, total - reviewed));
        typeStats.missing += Math.max(0, total - reviewed - pending);
      }
    }
    byType.push(typeStats);
  });

  const percentOf = (part: number, whole: number): number => (whole === 0 ? 100 : Math.floor((part * 100) / whole));
  const locales: LocaleCompletion[] = LOCALE_CODES.map((locale) => {
    const entry = perLocale.get(locale) ?? { total: 0, translated: 0, needsReview: 0 };
    const missing = Math.max(0, entry.total - entry.translated - entry.needsReview);
    return {
      locale,
      isSource: locale === SOURCE_LOCALE,
      total: entry.total,
      translated: entry.translated,
      needsReview: entry.needsReview,
      missing,
      percent: percentOf(entry.translated, entry.total),
    };
  });
  const targets = locales.filter((entry) => !entry.isSource);
  const pairs = targets.reduce((sum, entry) => sum + entry.total, 0);
  return {
    locales,
    byType,
    totalEntities,
    missingCount: targets.reduce((sum, entry) => sum + entry.missing, 0),
    needsReviewCount: targets.reduce((sum, entry) => sum + entry.needsReview, 0),
    percent: percentOf(
      targets.reduce((sum, entry) => sum + entry.translated, 0),
      pairs,
    ),
  };
}
