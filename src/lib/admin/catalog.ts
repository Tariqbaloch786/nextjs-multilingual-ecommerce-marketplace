/**
 * Catalog administration: categories, brands, attributes and attribute values
 * (SERVER ONLY — imports Prisma). Every exported function takes the StaffUser and
 * refuses non-admins first (AdminAccessError "forbidden"), so a seller learns nothing,
 * not even whether an id exists. The "use server" wrappers live in
 * src/actions/admin/catalog.ts (they guard with requireAdminAction as well, parse the
 * input with the schemas in src/components/admin/catalog/schemas.ts and revalidate).
 *
 * Failures that are not access errors throw CatalogError:
 *   validation    fieldErrors: dotted form path → i18n key (e.g. "translations.ru.slug")
 *   not_found     the row does not exist
 *   conflict      the row changed meanwhile (categories: updatedAt), or a value list changed,
 *                 or a category tree write deadlocked twice (reason "stale")
 *   in_use        delete refused; `usage` says why (products, children, promos, banners, …)
 *   invalid_state move refused; `reason` = cycle | depth | parentHasProducts | systemAttribute
 *
 * Category tree writes (create, update, move, delete) are serialised by one lock — see
 * "Category tree lock" below, which also describes the leaf lock product writers take.
 *
 * Translation save rule (one transaction with the main row), per locale:
 *   all translatable fields empty → no row (an existing non-English row is deleted);
 *   values changed compared with the database → upsert with needsReview = false;
 *   unchanged → the row keeps its needsReview flag.
 * Category slugs: an empty slug is generated from the locale's name; a given slug must
 * be free in that locale (else translations.<locale>.slug = admin.form.errors.slugTaken).
 *
 * Audit (src/lib/admin/audit.ts), in each write's transaction: <entity>.create / .update
 * (changed main fields + changed locales) / .delete for category, brand, attribute and
 * attributeValue; category.move, category.activate / .deactivate, attribute.reorder;
 * image / logo changes are category.update / brand.update ({ imageUrl } / { logoUrl }).
 */
import { Prisma, type AttributeType } from "@prisma/client";
import { isCategoryIconKey } from "@/components/admin/catalog/category-icons";
import {
  applyMove,
  checkPlacement,
  childIds,
  indexCategories,
  totalProductCounts,
  type CategoryLink,
  type MoveProblem,
} from "@/components/admin/catalog/category-rules";
import {
  BRAND_SLUG_MAX,
  isSystemAttributeKey,
  type AttributeFormOutput,
  type AttributeTypeValue,
  type AttributeValueFormOutput,
  type BrandFormOutput,
  type CatalogTranslatableType,
  type CategoryFormOutput,
  type TranslationStatesOf,
} from "@/components/admin/catalog/schemas";
import type { BRANDS_TABLE, ATTRIBUTES_TABLE, TranslationFilterValue } from "@/components/admin/catalog/table-config";
import { formError, HEX_COLOR_PATTERN } from "@/components/admin/form/schema";
import { normalizeForSearch } from "@/components/admin/ui/tree-utils";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import { AdminAccessError, isAdmin, type AdminActionError, type StaffUser } from "@/lib/admin/access";
import { changedFields, diffEntry, isEmptyDiff, keyedDiff, writeAdminLog, writeAdminLogs, type AdminLogEntry, type KeyedDiff } from "@/lib/admin/audit";
import { resolvePage, type TableParams } from "@/lib/admin/table-params";
import { getEntityDef, SOURCE_LOCALE, statusesOf, type TranslationRowState, type TranslationStatus } from "@/lib/admin/translatable";
import { ensureUniqueSlug, generateSlug } from "@/lib/admin/translations";
import { fromDbLocale, pickTranslation, toDbLocale } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import { isValidSlug, normalizeSlugInput, truncateSlug, withSlugSuffix } from "@/lib/slugify";
import { deleteEntityUploads, deleteUploadedImage, isUploadUrlForEntity, thumbUrlFor, type UploadKind } from "@/lib/storage";

type Tx = Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type CatalogFailureReason = Exclude<MoveProblem, "notFound"> | "systemAttribute" | "stale";

/** What still uses a row whose deletion was refused. */
export interface CatalogUsage {
  products?: number;
  children?: number;
  promos?: string[];
  /** ProductAttribute rows (specs / facets). */
  productAttributes?: number;
  variants?: number;
  /** Banners whose link points at the category (`/c/{id}`). */
  banners?: number;
}

export type CatalogErrorCode = Extract<AdminActionError, "validation" | "not_found" | "conflict" | "in_use" | "invalid_state">;

export class CatalogError extends Error {
  readonly code: CatalogErrorCode;
  readonly fieldErrors?: Record<string, string>;
  readonly reason?: CatalogFailureReason;
  readonly usage?: CatalogUsage;

  constructor(code: CatalogErrorCode, details: { fieldErrors?: Record<string, string>; reason?: CatalogFailureReason; usage?: CatalogUsage; message?: string } = {}) {
    super(details.message ?? code);
    this.name = "CatalogError";
    this.code = code;
    this.fieldErrors = details.fieldErrors;
    this.reason = details.reason;
    this.usage = details.usage;
  }
}

function assertAdmin(user: StaffUser): void {
  if (!isAdmin(user)) throw new AdminAccessError("forbidden", `user ${user.id} (seller ${user.sellerId ?? "none"}) → catalog administration`);
}

const isUniqueViolation = (error: unknown): boolean => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/** Runs `fn` again when a concurrent writer took a unique value between our check and our write. */
async function retryOnUnique<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      if (isUniqueViolation(error) && attempt < 2) continue;
      if (isUniqueViolation(error)) throw new CatalogError("conflict", { message: "unique value taken concurrently" });
      throw error;
    }
  }
}

const TX_OPTIONS = { timeout: 20_000, maxWait: 10_000 } as const;

// ---------------------------------------------------------------------------
// Translation helpers (shared by the four entity types)
// ---------------------------------------------------------------------------

type RowValues = Record<string, string | null>;

interface ExistingTranslation {
  locale: LocaleCode;
  needsReview: boolean;
  values: RowValues;
}

interface LocaleWrite {
  locale: LocaleCode;
  values: RowValues;
}

const clean = (value: string | null | undefined): string | null => {
  const trimmed = (value ?? "").trim();
  return trimmed === "" ? null : trimmed;
};

function fieldList(type: CatalogTranslatableType): string[] {
  return getEntityDef(type).fields.map((field) => field.name);
}

/** Saved states for the editors (every locale; "" for empty values). */
function toStates<T extends CatalogTranslatableType>(type: T, rows: readonly ExistingTranslation[]): TranslationStatesOf<T> {
  const fields = fieldList(type);
  const out = {} as Record<LocaleCode, { exists: boolean; needsReview: boolean; values: Record<string, string> }>;
  for (const locale of LOCALE_CODES) {
    const row = rows.find((entry) => entry.locale === locale);
    out[locale] = {
      exists: Boolean(row),
      needsReview: row?.needsReview ?? false,
      values: Object.fromEntries(fields.map((name) => [name, row?.values[name] ?? ""])),
    };
  }
  return out as unknown as TranslationStatesOf<T>;
}

function statusesFrom(type: CatalogTranslatableType, rows: readonly ExistingTranslation[]): Record<LocaleCode, TranslationStatus> {
  const map: Partial<Record<LocaleCode, TranslationRowState>> = {};
  for (const row of rows) map[row.locale] = { needsReview: row.needsReview, values: row.values };
  return statusesOf(type, map);
}

/** The save rule (see the file header): which locales to write and which rows to delete. */
function planWrites(type: CatalogTranslatableType, input: Readonly<Record<LocaleCode, Readonly<Record<string, string>>>>, existing: readonly ExistingTranslation[]): { writes: LocaleWrite[]; deletes: LocaleCode[] } {
  const fields = fieldList(type);
  const writes: LocaleWrite[] = [];
  const deletes: LocaleCode[] = [];
  for (const locale of LOCALE_CODES) {
    const values: RowValues = {};
    for (const name of fields) values[name] = clean(input[locale]?.[name]);
    const empty = fields.every((name) => values[name] === null);
    const current = existing.find((row) => row.locale === locale);
    if (empty) {
      if (locale === SOURCE_LOCALE) throw new CatalogError("validation", { fieldErrors: { [`translations.${locale}.${fields[0]}`]: formError("required") } });
      if (current) deletes.push(locale);
      continue;
    }
    const changed = !current || fields.some((name) => clean(current.values[name]) !== values[name]);
    if (changed) writes.push({ locale, values });
  }
  return { writes, deletes };
}

/** Audit rows of an applied translation plan: the written / deleted locales, before and after (changed fields only). */
function translationAuditOf(plan: { writes: readonly LocaleWrite[]; deletes: readonly LocaleCode[] }, existing: readonly ExistingTranslation[]): KeyedDiff {
  const before: Record<string, RowValues | null> = {};
  const after: Record<string, RowValues | null> = {};
  for (const write of plan.writes) {
    before[write.locale] = existing.find((row) => row.locale === write.locale)?.values ?? null;
    after[write.locale] = { ...write.values };
  }
  for (const locale of plan.deletes) {
    before[locale] = existing.find((row) => row.locale === locale)?.values ?? null;
    after[locale] = null;
  }
  return keyedDiff(before, after);
}

/**
 * "<entity>.create" (before null, after = main fields + translations) or "<entity>.update"
 * (changed main fields + changed locales), or null when the save changed nothing.
 */
function saveEntry(
  entity: "category" | "brand" | "attribute" | "attributeValue",
  id: number,
  main: { before: Record<string, unknown> | null; after: Record<string, unknown> },
  translations: KeyedDiff,
): AdminLogEntry | null {
  if (main.before === null) return { action: `${entity}.create`, entity, entityId: id, before: null, after: { ...main.after, translations: translations.after } };
  const diff = changedFields(main.before, main.after);
  const before: Record<string, unknown> = { ...diff.before };
  const after: Record<string, unknown> = { ...diff.after };
  if (!isEmptyDiff(translations)) {
    before.translations = translations.before;
    after.translations = translations.after;
  }
  if (Object.keys(before).length === 0 && Object.keys(after).length === 0) return null;
  return { action: `${entity}.update`, entity, entityId: id, before, after };
}

const englishOf = <R extends { locale: string }>(rows: readonly R[]): R | undefined => rows.find((row) => row.locale === "en");

const translationFilterMatches = (statuses: Record<LocaleCode, TranslationStatus>, filter: TranslationFilterValue | null): boolean => {
  if (!filter) return true;
  const list = LOCALE_CODES.map((code) => statuses[code]);
  if (filter === "incomplete") return list.includes("missing");
  if (filter === "needsReview") return list.includes("needsReview");
  return list.every((status) => status === "translated");
};

/** Name in the admin locale (English fallback, then any locale) and the locale it came from (for `lang`). */
function nameOf<R extends { locale: Parameters<typeof fromDbLocale>[0] }>(rows: readonly R[], locale: LocaleCode, read: (row: R) => string, fallback: string): { name: string; locale: LocaleCode | null } {
  const picked = pickTranslation(rows, locale);
  if (picked) return { name: read(picked), locale: fromDbLocale(picked.locale) };
  const any = rows[0];
  return any ? { name: read(any), locale: fromDbLocale(any.locale) } : { name: fallback, locale: null };
}

function collatorFor(locale: LocaleCode): Intl.Collator {
  return new Intl.Collator(locale, { sensitivity: "base", numeric: true });
}

// ---------------------------------------------------------------------------
// Uploads (category image, brand logo)
// ---------------------------------------------------------------------------

/** Checks a client-sent upload URL (null = remove) for an entity. */
function assertUploadUrl(url: string | null, kind: UploadKind, id: number): void {
  if (url !== null && !isUploadUrlForEntity(url, kind, id)) throw new CatalogError("validation", { fieldErrors: { url: formError("url") } });
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

interface LinkRow extends CategoryLink {
  updatedAt: Date;
  iconKey: string | null;
  imageUrl: string | null;
  isActive: boolean;
}

async function loadLinks(db: Tx): Promise<LinkRow[]> {
  const rows = await db.category.findMany({
    select: { id: true, parentId: true, sortOrder: true, updatedAt: true, iconKey: true, imageUrl: true, isActive: true, _count: { select: { products: true } } },
  });
  return rows.map((row) => ({
    id: row.id,
    parentId: row.parentId,
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt,
    iconKey: row.iconKey,
    imageUrl: row.imageUrl,
    isActive: row.isActive,
    directProducts: row._count.products,
  }));
}

// ---------------------------------------------------------------------------
// Category tree lock
// ---------------------------------------------------------------------------
//
// Every write that can change the tree — saveCategory (create or update), moveCategory,
// deleteCategory — runs in withCategoryTreeLock: the transaction's FIRST statement
// X-locks every Category row (one primary-key scan in id order), then the tree is read
// again and validated under the lock. Tree writes are therefore serialised: two moves can
// no longer both validate against the same snapshot (a cycle, a 4-level branch, or one
// move's renumbering silently undoing the other's). Only rows that differ from the locked
// read are written (writeLinkChanges).
//
// Why the read under the lock is current: InnoDB (REPEATABLE READ) creates a
// transaction's read view at its first plain, non-locking read, and Prisma's BEGIN reads
// nothing, so loadLinks right after the lock sees every commit made before the lock was
// granted (checked on MariaDB 10.4).
//
// Product writers take the other half: lockCategoriesForProducts SHARE-locks every
// Category row with the same ordered scan, before their first write. Shared locks do not
// block each other (product saves stay parallel) but exclude a tree write, so "products
// live on leaves" survives a subcategory being created while a product is saved into the
// same leaf: whichever side locks second sees the other's commit (the tree writer counts
// direct products, the product writer reads children from its own locking read).
//
// Deadlock freedom: both lock sets are taken by one primary-key-ordered scan (FORCE INDEX,
// so the optimiser cannot pick a secondary index and another order) that is the first
// lock of its transaction, so a transaction waiting for it holds no lock anybody needs.
// Other writers lock at most one category row (setCategoryActive, setCategoryImage, a
// foreign-key check of a promo or a single translation) and need nothing from a tree
// writer afterwards. A writer outside this protocol that locks several categories in
// another order (e.g. a bulk translation) can still deadlock with a tree write; MariaDB
// then aborts one side and the tree write is retried once, then reported as `conflict`
// (reason "stale": reload and try again).

/**
 * A deadlock the server resolved by rolling this transaction back (retry it): P2034 from
 * a Prisma query, or MySQL/MariaDB error 1213 from a raw statement such as the locks
 * here (Prisma reports raw failures as P2010 with the server code in `meta.code`).
 */
export function isTransactionDeadlock(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  return error.code === "P2034" || (error.code === "P2010" && String(error.meta?.code ?? "") === "1213");
}

/** X-locks every category row (primary-key order) and returns the tree as read under the lock. */
async function lockCategoryTree(tx: Tx): Promise<LinkRow[]> {
  await tx.$queryRaw`SELECT id FROM Category FORCE INDEX (PRIMARY) ORDER BY id FOR UPDATE`;
  return loadLinks(tx);
}

/** Runs a tree write under the tree lock (see above); a deadlock is retried once, then `conflict`. */
async function withCategoryTreeLock<T>(work: (tx: Tx, links: LinkRow[]) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => work(tx, await lockCategoryTree(tx)), TX_OPTIONS);
    } catch (error) {
      if (!isTransactionDeadlock(error)) throw error;
      if (attempt >= 1) throw new CatalogError("conflict", { reason: "stale", message: "category tree write deadlocked twice" });
    }
  }
}

/** Whether a product may be placed in a category: a leaf, a category with subcategories, or no category at all. */
export type ProductCategoryState = "leaf" | "notLeaf" | "missing";

/**
 * Leaf rule for product writes ("products live on leaves"), the product half of the tree
 * lock above: SHARE-locks every category row (same primary-key order as the tree lock)
 * and returns, per requested id, whether a product may live there. Call it inside the
 * product transaction BEFORE its first write — plain reads before it are fine, because
 * the answer comes from this locking read (always the latest committed rows), not from
 * the transaction's snapshot. The locks last until the transaction ends, so no
 * subcategory can appear under these categories before the product rows are committed.
 * Editor: saveProductAs (src/lib/admin/products.ts). CSV import: call it with every
 * category id a created or re-categorised product gets, and refuse "notLeaf" / "missing".
 */
export async function lockCategoriesForProducts(tx: Tx, categoryIds: Iterable<number>): Promise<Map<number, ProductCategoryState>> {
  const rows = await tx.$queryRaw<{ id: number; parentId: number | null }[]>`SELECT id, parentId FROM Category FORCE INDEX (PRIMARY) ORDER BY id LOCK IN SHARE MODE`;
  const known = new Set<number>();
  const parents = new Set<number>();
  for (const row of rows) {
    known.add(Number(row.id));
    if (row.parentId !== null) parents.add(Number(row.parentId));
  }
  const states = new Map<number, ProductCategoryState>();
  for (const id of categoryIds) states.set(id, !known.has(id) ? "missing" : parents.has(id) ? "notLeaf" : "leaf");
  return states;
}

/** `/c/{id}` or `/p/{id}`, optionally followed by a query, a fragment or a slash (banner-form.ts builds the bare form). */
const BANNER_TARGET = /^\/([cp])\/(\d{1,10})(?:[/?#]|$)/;

/**
 * How many banners link to each category (`/c/{id}`) or product (`/p/{id}`), active or
 * not (a hidden banner can be shown again). Deleting a linked category / product is
 * refused: the slide would lead to a 404. `ids` limits the result.
 */
export async function bannerLinkCounts(db: Tx, kind: "category" | "product", ids?: readonly number[]): Promise<Map<number, number>> {
  const letter = kind === "category" ? "c" : "p";
  const rows = await db.banner.findMany({ where: { linkUrl: { startsWith: `/${letter}/` } }, select: { linkUrl: true } });
  const wanted = ids ? new Set(ids) : null;
  const counts = new Map<number, number>();
  for (const row of rows) {
    const match = BANNER_TARGET.exec((row.linkUrl ?? "").trim());
    if (!match || match[1] !== letter) continue;
    const id = Number(match[2]);
    if (wanted && !wanted.has(id)) continue;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

/** Writes rows whose parent or sortOrder changed (rows are diffed by identity, see applyMove). */
async function writeLinkChanges(db: Tx, before: readonly LinkRow[], after: readonly LinkRow[]): Promise<number> {
  let changed = 0;
  for (let index = 0; index < after.length; index += 1) {
    const next = after[index];
    if (next === before[index]) continue;
    await db.category.update({ where: { id: next.id }, data: { parentId: next.parentId, sortOrder: next.sortOrder } });
    changed += 1;
  }
  return changed;
}

export interface AdminCategoryRow {
  id: number;
  parentId: number | null;
  sortOrder: number;
  /** Admin-locale name (English fallback). */
  name: string;
  /** Language of `name` (null when the category has no translation at all). */
  nameLocale: LocaleCode | null;
  iconKey: string | null;
  imageUrl: string | null;
  thumbUrl: string | null;
  isActive: boolean;
  directProducts: number;
  /** Products in this category and every descendant. */
  totalProducts: number;
  /** Promo codes scoped to this category (they block deleting it). */
  promoCodes: string[];
  /** Banners linking to `/c/{id}` (they block deleting it). */
  bannerLinks: number;
  statuses: Record<LocaleCode, TranslationStatus>;
}

/** Every category (active or not) with counts and translation statuses, for the tree page. */
export async function getCategoryAdminRows(user: StaffUser, locale: LocaleCode): Promise<AdminCategoryRow[]> {
  assertAdmin(user);
  const [rows, promos, banners] = await Promise.all([
    prisma.category.findMany({
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      select: {
        id: true,
        parentId: true,
        sortOrder: true,
        iconKey: true,
        imageUrl: true,
        isActive: true,
        _count: { select: { products: true } },
        translations: { select: { locale: true, needsReview: true, name: true, slug: true } },
      },
    }),
    prisma.promo.findMany({ where: { categoryId: { not: null } }, select: { code: true, categoryId: true }, orderBy: { code: "asc" } }),
    bannerLinkCounts(prisma, "category"),
  ]);
  const index = indexCategories(rows.map((row) => ({ id: row.id, parentId: row.parentId, sortOrder: row.sortOrder, directProducts: row._count.products })));
  const totals = totalProductCounts(index);
  const promosBy = new Map<number, string[]>();
  for (const promo of promos) {
    if (promo.categoryId === null) continue;
    promosBy.set(promo.categoryId, [...(promosBy.get(promo.categoryId) ?? []), promo.code]);
  }
  return rows.map((row) => {
    const picked = nameOf(row.translations, locale, (entry) => entry.name, `#${row.id}`);
    const existing = row.translations.map((entry) => ({ locale: fromDbLocale(entry.locale), needsReview: entry.needsReview, values: { name: entry.name, slug: entry.slug } }));
    return {
      id: row.id,
      parentId: row.parentId,
      sortOrder: row.sortOrder,
      name: picked.name,
      nameLocale: picked.locale,
      iconKey: row.iconKey,
      imageUrl: row.imageUrl,
      thumbUrl: thumbUrlFor(row.imageUrl),
      isActive: row.isActive,
      directProducts: row._count.products,
      totalProducts: totals.get(row.id) ?? row._count.products,
      promoCodes: promosBy.get(row.id) ?? [],
      bannerLinks: banners.get(row.id) ?? 0,
      statuses: statusesFrom("category", existing),
    };
  });
}

export interface CategoryEditorData {
  id: number;
  parentId: number | null;
  iconKey: string | null;
  imageUrl: string | null;
  thumbUrl: string | null;
  isActive: boolean;
  /** Version for optimistic concurrency (ISO). */
  updatedAt: string;
  translations: TranslationStatesOf<"category">;
  usage: { directProducts: number; totalProducts: number; children: number; promos: string[] };
}

function categoryRowsOf(rows: readonly { locale: Parameters<typeof fromDbLocale>[0]; needsReview: boolean; name: string; slug: string; metaTitle: string | null; metaDescription: string | null }[]): ExistingTranslation[] {
  return rows.map((row) => ({
    locale: fromDbLocale(row.locale),
    needsReview: row.needsReview,
    values: { name: row.name, slug: row.slug, metaTitle: row.metaTitle, metaDescription: row.metaDescription },
  }));
}

/** Everything the category editor shows (all locales). */
export async function getCategoryEditor(user: StaffUser, id: number): Promise<CategoryEditorData> {
  assertAdmin(user);
  const category = await prisma.category.findUnique({
    where: { id },
    include: { translations: true, promos: { select: { code: true }, orderBy: { code: "asc" } } },
  });
  if (!category) throw new CatalogError("not_found");
  const links = await loadLinks(prisma);
  const index = indexCategories(links);
  return {
    id: category.id,
    parentId: category.parentId,
    iconKey: category.iconKey,
    imageUrl: category.imageUrl,
    thumbUrl: thumbUrlFor(category.imageUrl),
    isActive: category.isActive,
    updatedAt: category.updatedAt.toISOString(),
    translations: toStates("category", categoryRowsOf(category.translations)),
    usage: {
      directProducts: index.byId.get(id)?.directProducts ?? 0,
      totalProducts: totalProductCounts(index).get(id) ?? 0,
      children: childIds(index, id).length,
      promos: category.promos.map((promo) => promo.code),
    },
  };
}

async function writeCategoryTranslations(db: Tx, categoryId: number, input: CategoryFormOutput["translations"]): Promise<KeyedDiff> {
  const existing = categoryRowsOf(await db.categoryTranslation.findMany({ where: { categoryId } }));
  const plan = planWrites("category", input, existing);
  const fieldErrors: Record<string, string> = {};
  for (const write of plan.writes) {
    const given = write.values.slug;
    if (!given) {
      write.values.slug = await generateSlug("category", write.locale, write.values.name ?? "", {
        excludeId: categoryId,
        fallback: write.locale === SOURCE_LOCALE ? "category" : (clean(input[SOURCE_LOCALE].slug) ?? "category"),
        db,
      });
      continue;
    }
    const free = await ensureUniqueSlug("category", write.locale, given, categoryId, db);
    if (free !== given) fieldErrors[`translations.${write.locale}.slug`] = formError("slugTaken");
  }
  if (Object.keys(fieldErrors).length > 0) throw new CatalogError("validation", { fieldErrors });
  if (plan.deletes.length > 0) await db.categoryTranslation.deleteMany({ where: { categoryId, locale: { in: plan.deletes.map(toDbLocale) } } });
  for (const write of plan.writes) {
    const data = {
      name: write.values.name ?? "",
      slug: write.values.slug ?? "",
      metaTitle: write.values.metaTitle,
      metaDescription: write.values.metaDescription,
      needsReview: false,
    };
    const dbLocale = toDbLocale(write.locale);
    await db.categoryTranslation.upsert({ where: { categoryId_locale: { categoryId, locale: dbLocale } }, create: { categoryId, locale: dbLocale, ...data }, update: data });
  }
  return translationAuditOf(plan, existing);
}

export interface SaveCategoryInput {
  /** null = create. */
  id: number | null;
  /** The version the editor loaded (CategoryEditorData.updatedAt); null skips the check. */
  updatedAt: string | null;
  values: CategoryFormOutput;
}

/**
 * Creates or updates a category with its translations in one transaction, under the
 * category tree lock (the parent rules are checked against the tree read under it).
 */
export async function saveCategory(user: StaffUser, input: SaveCategoryInput): Promise<{ id: number; created: boolean }> {
  assertAdmin(user);
  const { values } = input;
  return retryOnUnique(() =>
    withCategoryTreeLock(async (tx, links) => {
      const index = indexCategories(links);
      const current = input.id === null ? null : (index.byId.get(input.id) ?? null);
      if (input.id !== null && !current) throw new CatalogError("not_found");
      if (current && input.updatedAt && current.updatedAt.toISOString() !== input.updatedAt) throw new CatalogError("conflict", { reason: "stale" });

      const fieldErrors: Record<string, string> = {};
      if (values.iconKey !== null && !isCategoryIconKey(values.iconKey) && values.iconKey !== current?.iconKey) fieldErrors.iconKey = formError("option");
      const parentChanged = !current || current.parentId !== values.parentId;
      if (parentChanged) {
        const problem = checkPlacement(index, current?.id ?? null, values.parentId);
        if (problem) fieldErrors.parentId = problem === "notFound" ? formError("option") : `admin.categories.errors.${problem}`;
      }
      if (Object.keys(fieldErrors).length > 0) throw new CatalogError("validation", { fieldErrors });

      let id: number;
      if (!current) {
        // New categories go last; the siblings are renumbered 0..n-1 on the way (like every
        // move and delete), writing only rows whose sortOrder differs from the locked read.
        const siblings = childIds(index, values.parentId);
        const created = await tx.category.create({ data: { parentId: values.parentId, iconKey: values.iconKey, isActive: values.isActive, sortOrder: siblings.length }, select: { id: true } });
        id = created.id;
        for (const [order, sibling] of siblings.entries()) {
          if (index.byId.get(sibling)?.sortOrder !== order) await tx.category.update({ where: { id: sibling }, data: { sortOrder: order } });
        }
      } else {
        id = current.id;
        const updated = await tx.category.updateMany({ where: { id, updatedAt: current.updatedAt }, data: { iconKey: values.iconKey, isActive: values.isActive } });
        if (updated.count === 0) throw new CatalogError("conflict", { reason: "stale" });
        if (parentChanged) await writeLinkChanges(tx, links, applyMove(links, id, values.parentId, Number.MAX_SAFE_INTEGER));
      }
      const translations = await writeCategoryTranslations(tx, id, values.translations);
      const main = { parentId: values.parentId, iconKey: values.iconKey, isActive: values.isActive };
      await writeAdminLogs(tx, user, [
        saveEntry("category", id, { before: current ? { parentId: current.parentId, iconKey: current.iconKey, isActive: current.isActive } : null, after: main }, translations),
      ]);
      return { id, created: !current };
    }),
  );
}

/**
 * Moves a category under `parentId` (null = top level) at `position` among its new
 * siblings, validated and renumbered against the tree read under the tree lock.
 */
export async function moveCategory(user: StaffUser, input: { id: number; parentId: number | null; position: number }): Promise<{ changed: boolean }> {
  assertAdmin(user);
  return withCategoryTreeLock(async (tx, links) => {
    const index = indexCategories(links);
    const problem = checkPlacement(index, input.id, input.parentId);
    if (problem === "notFound") throw new CatalogError("not_found");
    if (problem) throw new CatalogError("invalid_state", { reason: problem });
    const next = applyMove(links, input.id, input.parentId, input.position);
    const changed = await writeLinkChanges(tx, links, next);
    const before = links.find((row) => row.id === input.id);
    const after = next.find((row) => row.id === input.id);
    if (changed > 0 && before && after) {
      await writeAdminLogs(tx, user, [
        diffEntry({ action: "category.move", entity: "category", entityId: input.id }, { parentId: before.parentId, sortOrder: before.sortOrder }, { parentId: after.parentId, sortOrder: after.sortOrder }),
      ]);
    }
    return { changed: changed > 0 };
  });
}

/** Shows / hides a category on the storefront (menus, listings and its page). */
export async function setCategoryActive(user: StaffUser, input: { id: number; isActive: boolean }): Promise<void> {
  assertAdmin(user);
  await prisma.$transaction(async (tx) => {
    const current = await tx.category.findUnique({ where: { id: input.id }, select: { isActive: true } });
    if (!current) throw new CatalogError("not_found");
    const result = await tx.category.updateMany({ where: { id: input.id }, data: { isActive: input.isActive } });
    if (result.count === 0) throw new CatalogError("not_found");
    if (current.isActive !== input.isActive) {
      await writeAdminLog(tx, user, {
        action: input.isActive ? "category.activate" : "category.deactivate",
        entity: "category",
        entityId: input.id,
        before: { isActive: current.isActive },
        after: { isActive: input.isActive },
      });
    }
  }, TX_OPTIONS);
}

/**
 * Deletes a category that has no subcategories, no products in its subtree, no promo
 * code scoped to it and no banner linking to it (in_use with the counts otherwise),
 * renumbers its former siblings and removes its uploads. Runs under the tree lock.
 */
export async function deleteCategory(user: StaffUser, id: number): Promise<void> {
  assertAdmin(user);
  await withCategoryTreeLock(async (tx, links) => {
    const index = indexCategories(links);
    const row = index.byId.get(id);
    if (!row) throw new CatalogError("not_found");
    const children = childIds(index, id).length;
    const products = totalProductCounts(index).get(id) ?? 0;
    const promos = (await tx.promo.findMany({ where: { categoryId: id }, select: { code: true }, orderBy: { code: "asc" } })).map((promo) => promo.code);
    const banners = (await bannerLinkCounts(tx, "category", [id])).get(id) ?? 0;
    if (children > 0 || products > 0 || promos.length > 0 || banners > 0) throw new CatalogError("in_use", { usage: { children, products, promos, banners } });
    const english = englishOf(await tx.categoryTranslation.findMany({ where: { categoryId: id }, select: { locale: true, name: true, slug: true } }));
    await tx.category.delete({ where: { id } });
    await writeAdminLog(tx, user, {
      action: "category.delete",
      entity: "category",
      entityId: id,
      before: { parentId: row.parentId, name: english?.name ?? null, slug: english?.slug ?? null, isActive: row.isActive },
      after: null,
    });
    const remaining = childIds(index, row.parentId).filter((sibling) => sibling !== id);
    for (const [order, sibling] of remaining.entries()) {
      if (index.byId.get(sibling)?.sortOrder !== order) await tx.category.update({ where: { id: sibling }, data: { sortOrder: order } });
    }
  });
  await deleteEntityUploads("category", id);
}

/** Sets (an uploaded URL of this category) or removes the category image; old uploads are deleted after the commit. */
export async function setCategoryImage(user: StaffUser, input: { id: number; url: string | null }): Promise<{ imageUrl: string | null; thumbUrl: string | null }> {
  assertAdmin(user);
  const current = await prisma.category.findUnique({ where: { id: input.id }, select: { imageUrl: true } });
  if (!current) throw new CatalogError("not_found");
  assertUploadUrl(input.url, "category", input.id);
  await prisma.$transaction(async (tx) => {
    await tx.category.update({ where: { id: input.id }, data: { imageUrl: input.url } });
    await writeAdminLogs(tx, user, [diffEntry({ action: "category.update", entity: "category", entityId: input.id }, { imageUrl: current.imageUrl }, { imageUrl: input.url })]);
  });
  if (current.imageUrl && current.imageUrl !== input.url) await deleteUploadedImage(current.imageUrl, { scope: { kind: "category", entityId: input.id } });
  return { imageUrl: input.url, thumbUrl: thumbUrlFor(input.url) };
}

// ---------------------------------------------------------------------------
// Brands
// ---------------------------------------------------------------------------

export interface AdminBrandRow {
  id: number;
  slug: string;
  logoUrl: string | null;
  thumbUrl: string | null;
  name: string;
  nameLocale: LocaleCode | null;
  products: number;
  createdAt: string;
  statuses: Record<LocaleCode, TranslationStatus>;
}

export interface AdminListPage<R> {
  rows: R[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

/** Brands for the admin table: search (slug or name in any language), filters, sort, paging (in memory; brands are few). */
export async function listAdminBrands(user: StaffUser, locale: LocaleCode, params: TableParams<typeof BRANDS_TABLE>): Promise<AdminListPage<AdminBrandRow>> {
  assertAdmin(user);
  const brands = await prisma.brand.findMany({
    select: {
      id: true,
      slug: true,
      logoUrl: true,
      createdAt: true,
      _count: { select: { products: true } },
      translations: { select: { locale: true, needsReview: true, name: true } },
    },
  });
  const needle = normalizeForSearch(params.q);
  const all = brands.map((brand) => {
    const picked = nameOf(brand.translations, locale, (row) => row.name, brand.slug);
    const existing = brand.translations.map((row) => ({ locale: fromDbLocale(row.locale), needsReview: row.needsReview, values: { name: row.name } }));
    return {
      row: {
        id: brand.id,
        slug: brand.slug,
        logoUrl: brand.logoUrl,
        thumbUrl: thumbUrlFor(brand.logoUrl),
        name: picked.name,
        nameLocale: picked.locale,
        products: brand._count.products,
        createdAt: brand.createdAt.toISOString(),
        statuses: statusesFrom("brand", existing),
      } satisfies AdminBrandRow,
      haystack: [brand.slug, ...brand.translations.map((row) => row.name)].map(normalizeForSearch),
    };
  });
  const filtered = all
    .filter((entry) => needle === "" || entry.haystack.some((text) => text.includes(needle)))
    .filter((entry) => translationFilterMatches(entry.row.statuses, params.filters.translation))
    .filter((entry) => params.filters.hasProducts === null || (entry.row.products > 0) === params.filters.hasProducts)
    .map((entry) => entry.row);
  const collator = collatorFor(locale);
  const direction = params.sort.desc ? -1 : 1;
  filtered.sort((a, b) => {
    let order = 0;
    if (params.sort.id === "slug") order = collator.compare(a.slug, b.slug);
    else if (params.sort.id === "products") order = a.products - b.products;
    else if (params.sort.id === "createdAt") order = a.createdAt.localeCompare(b.createdAt);
    else order = collator.compare(a.name, b.name);
    return order * direction || a.id - b.id;
  });
  const { page, pageCount, skip, take } = resolvePage(params, filtered.length);
  return { rows: filtered.slice(skip, skip + take), total: filtered.length, page, pageSize: params.pageSize, pageCount };
}

export interface BrandEditorData {
  id: number;
  slug: string;
  logoUrl: string | null;
  thumbUrl: string | null;
  translations: TranslationStatesOf<"brand">;
  usage: { products: number };
}

function brandRowsOf(rows: readonly { locale: Parameters<typeof fromDbLocale>[0]; needsReview: boolean; name: string; description: string | null }[]): ExistingTranslation[] {
  return rows.map((row) => ({ locale: fromDbLocale(row.locale), needsReview: row.needsReview, values: { name: row.name, description: row.description } }));
}

export async function getBrandEditor(user: StaffUser, id: number): Promise<BrandEditorData> {
  assertAdmin(user);
  const brand = await prisma.brand.findUnique({ where: { id }, include: { translations: true, _count: { select: { products: true } } } });
  if (!brand) throw new CatalogError("not_found");
  return {
    id: brand.id,
    slug: brand.slug,
    logoUrl: brand.logoUrl,
    thumbUrl: thumbUrlFor(brand.logoUrl),
    translations: toStates("brand", brandRowsOf(brand.translations)),
    usage: { products: brand._count.products },
  };
}

/** `slug`, or `slug-2`, `slug-3` … — the first brand slug no OTHER brand uses. */
export async function ensureUniqueBrandSlug(slug: string, excludeId: number | null, db: Tx = prisma): Promise<string> {
  const base = truncateSlug(slug, BRAND_SLUG_MAX) || "brand";
  const rows = await db.brand.findMany({ where: { slug: { startsWith: base }, ...(excludeId ? { NOT: { id: excludeId } } : {}) }, select: { slug: true } });
  const taken = new Set(rows.map((row) => row.slug.toLowerCase()));
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100_000; n += 1) {
    const candidate = withSlugSuffix(base, n);
    if (!taken.has(candidate)) {
      // A shortened base (to fit the suffix) may collide with rows we did not load.
      const clash = await db.brand.findFirst({ where: { slug: candidate, ...(excludeId ? { NOT: { id: excludeId } } : {}) }, select: { id: true } });
      if (!clash) return candidate;
      taken.add(candidate);
    }
  }
  throw new CatalogError("conflict", { message: `no free brand slug for ${base}` });
}

/** Live slug check for the brand form: normalised value, well-formed, free, first free suggestion. */
export async function checkBrandSlug(user: StaffUser, input: { slug: string; excludeId: number | null }): Promise<{ slug: string; valid: boolean; available: boolean; suggestion: string }> {
  assertAdmin(user);
  const normalized = truncateSlug(await normalizeSlugInput(input.slug, SOURCE_LOCALE), BRAND_SLUG_MAX);
  if (!isValidSlug(normalized)) return { slug: normalized, valid: false, available: false, suggestion: "" };
  const suggestion = await ensureUniqueBrandSlug(normalized, input.excludeId);
  return { slug: normalized, valid: true, available: suggestion === normalized, suggestion };
}

async function writeBrandTranslations(db: Tx, brandId: number, input: BrandFormOutput["translations"]): Promise<KeyedDiff> {
  const existing = brandRowsOf(await db.brandTranslation.findMany({ where: { brandId } }));
  const plan = planWrites("brand", input, existing);
  if (plan.deletes.length > 0) await db.brandTranslation.deleteMany({ where: { brandId, locale: { in: plan.deletes.map(toDbLocale) } } });
  for (const write of plan.writes) {
    const data = { name: write.values.name ?? "", description: write.values.description, needsReview: false };
    const dbLocale = toDbLocale(write.locale);
    await db.brandTranslation.upsert({ where: { brandId_locale: { brandId, locale: dbLocale } }, create: { brandId, locale: dbLocale, ...data }, update: data });
  }
  return translationAuditOf(plan, existing);
}

export async function saveBrand(user: StaffUser, input: { id: number | null; values: BrandFormOutput }): Promise<{ id: number; created: boolean }> {
  assertAdmin(user);
  const { values } = input;
  return retryOnUnique(() =>
    prisma.$transaction(async (tx) => {
      let before: { slug: string } | null = null;
      if (input.id !== null) {
        const exists = await tx.brand.findUnique({ where: { id: input.id }, select: { id: true, slug: true } });
        if (!exists) throw new CatalogError("not_found");
        before = { slug: exists.slug };
      }
      const clash = await tx.brand.findFirst({ where: { slug: values.slug, ...(input.id !== null ? { NOT: { id: input.id } } : {}) }, select: { id: true } });
      if (clash) throw new CatalogError("validation", { fieldErrors: { slug: formError("slugTaken") } });
      const id =
        input.id === null
          ? (await tx.brand.create({ data: { slug: values.slug }, select: { id: true } })).id
          : (await tx.brand.update({ where: { id: input.id }, data: { slug: values.slug }, select: { id: true } })).id;
      const translations = await writeBrandTranslations(tx, id, values.translations);
      await writeAdminLogs(tx, user, [saveEntry("brand", id, { before, after: { slug: values.slug } }, translations)]);
      return { id, created: input.id === null };
    }, TX_OPTIONS),
  ).catch((error: unknown) => {
    // A concurrent writer took the slug: report it on the field.
    if (error instanceof CatalogError && error.code === "conflict" && !error.reason) throw new CatalogError("validation", { fieldErrors: { slug: formError("slugTaken") } });
    throw error;
  });
}

/** Deletes a brand no product uses (in_use with the count otherwise) and its uploads. */
export async function deleteBrand(user: StaffUser, id: number): Promise<void> {
  assertAdmin(user);
  await prisma.$transaction(async (tx) => {
    const brand = await tx.brand.findUnique({
      where: { id },
      select: { id: true, slug: true, logoUrl: true, translations: { select: { locale: true, name: true } }, _count: { select: { products: true } } },
    });
    if (!brand) throw new CatalogError("not_found");
    if (brand._count.products > 0) throw new CatalogError("in_use", { usage: { products: brand._count.products } });
    await tx.brand.delete({ where: { id } });
    await writeAdminLog(tx, user, {
      action: "brand.delete",
      entity: "brand",
      entityId: id,
      before: { slug: brand.slug, name: englishOf(brand.translations)?.name ?? null, logoUrl: brand.logoUrl },
      after: null,
    });
  }, TX_OPTIONS);
  await deleteEntityUploads("brand", id);
}

export async function setBrandLogo(user: StaffUser, input: { id: number; url: string | null }): Promise<{ logoUrl: string | null; thumbUrl: string | null }> {
  assertAdmin(user);
  const current = await prisma.brand.findUnique({ where: { id: input.id }, select: { logoUrl: true } });
  if (!current) throw new CatalogError("not_found");
  assertUploadUrl(input.url, "brand", input.id);
  await prisma.$transaction(async (tx) => {
    await tx.brand.update({ where: { id: input.id }, data: { logoUrl: input.url } });
    await writeAdminLogs(tx, user, [diffEntry({ action: "brand.update", entity: "brand", entityId: input.id }, { logoUrl: current.logoUrl }, { logoUrl: input.url })]);
  });
  if (current.logoUrl && current.logoUrl !== input.url) await deleteUploadedImage(current.logoUrl, { scope: { kind: "brand", entityId: input.id } });
  return { logoUrl: input.url, thumbUrl: thumbUrlFor(input.url) };
}

// ---------------------------------------------------------------------------
// Attributes and values
// ---------------------------------------------------------------------------

export interface AdminAttributeRow {
  id: number;
  key: string;
  type: AttributeTypeValue;
  filterable: boolean;
  sortOrder: number;
  name: string;
  nameLocale: LocaleCode | null;
  valueCount: number;
  /** Products using the attribute (specs, facets or variant axes). */
  productCount: number;
  system: boolean;
  statuses: Record<LocaleCode, TranslationStatus>;
}

/** Distinct products per attribute (ProductAttribute rows). */
async function productsPerAttribute(): Promise<Map<number, number>> {
  const groups = await prisma.productAttribute.groupBy({ by: ["attributeId", "productId"] });
  const counts = new Map<number, number>();
  for (const group of groups) counts.set(group.attributeId, (counts.get(group.attributeId) ?? 0) + 1);
  return counts;
}

export async function listAdminAttributes(user: StaffUser, locale: LocaleCode, params: TableParams<typeof ATTRIBUTES_TABLE>): Promise<AdminListPage<AdminAttributeRow>> {
  assertAdmin(user);
  const [attributes, usage] = await Promise.all([
    prisma.attribute.findMany({
      select: {
        id: true,
        key: true,
        type: true,
        filterable: true,
        sortOrder: true,
        _count: { select: { values: true } },
        translations: { select: { locale: true, needsReview: true, name: true } },
      },
    }),
    productsPerAttribute(),
  ]);
  const needle = normalizeForSearch(params.q);
  const types = params.filters.type;
  const all = attributes.map((attribute) => {
    const picked = nameOf(attribute.translations, locale, (row) => row.name, attribute.key);
    const existing = attribute.translations.map((row) => ({ locale: fromDbLocale(row.locale), needsReview: row.needsReview, values: { name: row.name } }));
    return {
      row: {
        id: attribute.id,
        key: attribute.key,
        type: attribute.type,
        filterable: attribute.filterable,
        sortOrder: attribute.sortOrder,
        name: picked.name,
        nameLocale: picked.locale,
        valueCount: attribute._count.values,
        productCount: usage.get(attribute.id) ?? 0,
        system: isSystemAttributeKey(attribute.key),
        statuses: statusesFrom("attribute", existing),
      } satisfies AdminAttributeRow,
      haystack: [attribute.key, ...attribute.translations.map((row) => row.name)].map(normalizeForSearch),
    };
  });
  const filtered = all
    .filter((entry) => needle === "" || entry.haystack.some((text) => text.includes(needle)))
    .filter((entry) => types.length === 0 || types.includes(entry.row.type))
    .filter((entry) => params.filters.filterable === null || entry.row.filterable === params.filters.filterable)
    .filter((entry) => translationFilterMatches(entry.row.statuses, params.filters.translation))
    .map((entry) => entry.row);
  const collator = collatorFor(locale);
  const direction = params.sort.desc ? -1 : 1;
  filtered.sort((a, b) => {
    let order = 0;
    if (params.sort.id === "key") order = collator.compare(a.key, b.key);
    else if (params.sort.id === "name") order = collator.compare(a.name, b.name);
    else if (params.sort.id === "values") order = a.valueCount - b.valueCount;
    else if (params.sort.id === "usage") order = a.productCount - b.productCount;
    else order = a.sortOrder - b.sortOrder;
    return order * direction || a.id - b.id;
  });
  const { page, pageCount, skip, take } = resolvePage(params, filtered.length);
  return { rows: filtered.slice(skip, skip + take), total: filtered.length, page, pageSize: params.pageSize, pageCount };
}

/** Sort order a new attribute gets by default (right after the last one). */
export async function getNextAttributeSortOrder(user: StaffUser): Promise<number> {
  assertAdmin(user);
  const last = await prisma.attribute.aggregate({ _max: { sortOrder: true } });
  return (last._max.sortOrder ?? -1) + 1;
}

export interface AttributeValueRow {
  id: number;
  key: string;
  colorHex: string | null;
  sortOrder: number;
  label: string;
  labelLocale: LocaleCode | null;
  /** Products with this value as a spec / facet. */
  productCount: number;
  /** Variants using this value as their colour or second axis. */
  variantCount: number;
  statuses: Record<LocaleCode, TranslationStatus>;
  translations: TranslationStatesOf<"attributeValue">;
}

export interface AttributeEditorData {
  id: number;
  key: string;
  type: AttributeTypeValue;
  filterable: boolean;
  sortOrder: number;
  system: boolean;
  translations: TranslationStatesOf<"attribute">;
  values: AttributeValueRow[];
  usage: { products: number; productAttributes: number; variants: number };
}

function valueRowsOf(rows: readonly { locale: Parameters<typeof fromDbLocale>[0]; needsReview: boolean; value: string }[]): ExistingTranslation[] {
  return rows.map((row) => ({ locale: fromDbLocale(row.locale), needsReview: row.needsReview, values: { value: row.value } }));
}

/** The values of one attribute (display order) with labels, usage and translations. */
export async function getAttributeValueRows(user: StaffUser, attributeId: number, locale: LocaleCode, db: Tx = prisma): Promise<AttributeValueRow[]> {
  assertAdmin(user);
  const values = await db.attributeValue.findMany({ where: { attributeId }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }], include: { translations: true } });
  const ids = values.map((value) => value.id);
  const [facets, colorVariants, sizeVariants] = ids.length
    ? await Promise.all([
        db.productAttribute.groupBy({ by: ["valueId"], where: { valueId: { in: ids } }, _count: { _all: true } }),
        db.productVariant.groupBy({ by: ["colorValueId"], where: { colorValueId: { in: ids } }, _count: { _all: true } }),
        db.productVariant.groupBy({ by: ["sizeValueId"], where: { sizeValueId: { in: ids } }, _count: { _all: true } }),
      ])
    : [[], [], []];
  const facetCount = new Map(facets.map((group) => [group.valueId, group._count._all]));
  const variantCount = new Map<number, number>();
  for (const group of colorVariants) if (group.colorValueId !== null) variantCount.set(group.colorValueId, (variantCount.get(group.colorValueId) ?? 0) + group._count._all);
  for (const group of sizeVariants) if (group.sizeValueId !== null) variantCount.set(group.sizeValueId, (variantCount.get(group.sizeValueId) ?? 0) + group._count._all);
  return values.map((value) => {
    const rows = valueRowsOf(value.translations);
    const picked = nameOf(value.translations, locale, (row) => row.value, value.key);
    return {
      id: value.id,
      key: value.key,
      colorHex: value.colorHex,
      sortOrder: value.sortOrder,
      label: picked.name,
      labelLocale: picked.locale,
      productCount: facetCount.get(value.id) ?? 0,
      variantCount: variantCount.get(value.id) ?? 0,
      statuses: statusesFrom("attributeValue", rows),
      translations: toStates("attributeValue", rows),
    };
  });
}

async function attributeUsage(db: Tx, attributeId: number): Promise<{ products: number; productAttributes: number; variants: number }> {
  const [productAttributes, products, variants] = await Promise.all([
    db.productAttribute.count({ where: { attributeId } }),
    db.productAttribute.groupBy({ by: ["productId"], where: { attributeId } }),
    db.productVariant.count({ where: { OR: [{ colorValue: { attributeId } }, { sizeValue: { attributeId } }] } }),
  ]);
  return { products: products.length, productAttributes, variants };
}

export async function getAttributeEditor(user: StaffUser, id: number, locale: LocaleCode): Promise<AttributeEditorData> {
  assertAdmin(user);
  const attribute = await prisma.attribute.findUnique({ where: { id }, include: { translations: true } });
  if (!attribute) throw new CatalogError("not_found");
  const [values, usage] = await Promise.all([getAttributeValueRows(user, id, locale), attributeUsage(prisma, id)]);
  return {
    id: attribute.id,
    key: attribute.key,
    type: attribute.type,
    filterable: attribute.filterable,
    sortOrder: attribute.sortOrder,
    system: isSystemAttributeKey(attribute.key),
    translations: toStates(
      "attribute",
      attribute.translations.map((row) => ({ locale: fromDbLocale(row.locale), needsReview: row.needsReview, values: { name: row.name } })),
    ),
    values,
    usage,
  };
}

async function writeAttributeTranslations(db: Tx, attributeId: number, input: AttributeFormOutput["translations"]): Promise<KeyedDiff> {
  const rows = await db.attributeTranslation.findMany({ where: { attributeId } });
  const existing = rows.map((row) => ({ locale: fromDbLocale(row.locale), needsReview: row.needsReview, values: { name: row.name } }));
  const plan = planWrites("attribute", input, existing);
  if (plan.deletes.length > 0) await db.attributeTranslation.deleteMany({ where: { attributeId, locale: { in: plan.deletes.map(toDbLocale) } } });
  for (const write of plan.writes) {
    const data = { name: write.values.name ?? "", needsReview: false };
    const dbLocale = toDbLocale(write.locale);
    await db.attributeTranslation.upsert({ where: { attributeId_locale: { attributeId, locale: dbLocale } }, create: { attributeId, locale: dbLocale, ...data }, update: data });
  }
  return translationAuditOf(plan, existing);
}

/** Creates (key fixed from then on) or updates an attribute. System attributes keep their type. */
export async function saveAttribute(user: StaffUser, input: { id: number | null; values: AttributeFormOutput }): Promise<{ id: number; created: boolean }> {
  assertAdmin(user);
  const { values } = input;
  return retryOnUnique(() =>
    prisma.$transaction(async (tx) => {
      let id: number;
      let before: Record<string, unknown> | null = null;
      if (input.id === null) {
        const clash = await tx.attribute.findUnique({ where: { key: values.key }, select: { id: true } });
        if (clash) throw new CatalogError("validation", { fieldErrors: { key: formError("taken") } });
        id = (await tx.attribute.create({ data: { key: values.key, type: values.type as AttributeType, filterable: values.filterable, sortOrder: values.sortOrder }, select: { id: true } })).id;
      } else {
        const current = await tx.attribute.findUnique({ where: { id: input.id }, select: { id: true, key: true, type: true, filterable: true, sortOrder: true } });
        if (!current) throw new CatalogError("not_found");
        if (isSystemAttributeKey(current.key) && current.type !== values.type) {
          throw new CatalogError("validation", { fieldErrors: { type: "admin.attributes.errors.systemType" } });
        }
        id = current.id;
        before = { type: current.type, filterable: current.filterable, sortOrder: current.sortOrder };
        await tx.attribute.update({ where: { id }, data: { type: values.type as AttributeType, filterable: values.filterable, sortOrder: values.sortOrder } });
      }
      const translations = await writeAttributeTranslations(tx, id, values.translations);
      const after = { type: values.type, filterable: values.filterable, sortOrder: values.sortOrder };
      await writeAdminLogs(tx, user, [saveEntry("attribute", id, { before, after: before === null ? { key: values.key, ...after } : after }, translations)]);
      return { id, created: input.id === null };
    }, TX_OPTIONS),
  ).catch((error: unknown) => {
    if (error instanceof CatalogError && error.code === "conflict" && !error.reason) throw new CatalogError("validation", { fieldErrors: { key: formError("taken") } });
    throw error;
  });
}

/** Deletes an unused, non-system attribute (its values and translations go with it). */
export async function deleteAttribute(user: StaffUser, id: number): Promise<void> {
  assertAdmin(user);
  await prisma.$transaction(async (tx) => {
    const attribute = await tx.attribute.findUnique({ where: { id }, select: { key: true, type: true, translations: { select: { locale: true, name: true } }, _count: { select: { values: true } } } });
    if (!attribute) throw new CatalogError("not_found");
    if (isSystemAttributeKey(attribute.key)) throw new CatalogError("invalid_state", { reason: "systemAttribute" });
    const usage = await attributeUsage(tx, id);
    if (usage.productAttributes > 0 || usage.variants > 0) throw new CatalogError("in_use", { usage });
    await tx.attribute.delete({ where: { id } });
    await writeAdminLog(tx, user, {
      action: "attribute.delete",
      entity: "attribute",
      entityId: id,
      before: { key: attribute.key, type: attribute.type, name: englishOf(attribute.translations)?.name ?? null, values: attribute._count.values },
      after: null,
    });
  }, TX_OPTIONS);
}

async function writeValueTranslations(db: Tx, valueId: number, input: AttributeValueFormOutput["translations"]): Promise<KeyedDiff> {
  const existing = valueRowsOf(await db.attributeValueTranslation.findMany({ where: { valueId } }));
  const plan = planWrites("attributeValue", input, existing);
  if (plan.deletes.length > 0) await db.attributeValueTranslation.deleteMany({ where: { valueId, locale: { in: plan.deletes.map(toDbLocale) } } });
  for (const write of plan.writes) {
    const data = { value: write.values.value ?? "", needsReview: false };
    const dbLocale = toDbLocale(write.locale);
    await db.attributeValueTranslation.upsert({ where: { valueId_locale: { valueId, locale: dbLocale } }, create: { valueId, locale: dbLocale, ...data }, update: data });
  }
  return translationAuditOf(plan, existing);
}

/**
 * Creates or updates a value of `attributeId` (an id of another attribute is not_found).
 * Colour attributes need a #RRGGBB swatch; other types store none. New values go last.
 */
export async function saveAttributeValue(user: StaffUser, input: { attributeId: number; id: number | null; values: AttributeValueFormOutput }): Promise<{ id: number; created: boolean }> {
  assertAdmin(user);
  const { values } = input;
  return retryOnUnique(() =>
    prisma.$transaction(async (tx) => {
      const attribute = await tx.attribute.findUnique({ where: { id: input.attributeId }, select: { id: true, type: true } });
      if (!attribute) throw new CatalogError("not_found");
      const isColor = attribute.type === "color";
      if (isColor && !(values.colorHex && HEX_COLOR_PATTERN.test(values.colorHex))) {
        throw new CatalogError("validation", { fieldErrors: { colorHex: values.colorHex ? formError("hexColor") : formError("required") } });
      }
      const colorHex = isColor ? (values.colorHex ?? "").toUpperCase() : null;
      let id: number;
      let before: Record<string, unknown> | null = null;
      if (input.id === null) {
        const clash = await tx.attributeValue.findUnique({ where: { attributeId_key: { attributeId: attribute.id, key: values.key } }, select: { id: true } });
        if (clash) throw new CatalogError("validation", { fieldErrors: { key: formError("taken") } });
        const last = await tx.attributeValue.aggregate({ where: { attributeId: attribute.id }, _max: { sortOrder: true } });
        id = (await tx.attributeValue.create({ data: { attributeId: attribute.id, key: values.key, colorHex, sortOrder: (last._max.sortOrder ?? -1) + 1 }, select: { id: true } })).id;
      } else {
        const current = await tx.attributeValue.findFirst({ where: { id: input.id, attributeId: attribute.id }, select: { colorHex: true } });
        const updated = await tx.attributeValue.updateMany({ where: { id: input.id, attributeId: attribute.id }, data: { colorHex } });
        if (updated.count === 0 || !current) throw new CatalogError("not_found");
        before = { attributeId: attribute.id, colorHex: current.colorHex };
        id = input.id;
      }
      const translations = await writeValueTranslations(tx, id, values.translations);
      const after = before === null ? { attributeId: attribute.id, key: values.key, colorHex } : { attributeId: attribute.id, colorHex };
      await writeAdminLogs(tx, user, [saveEntry("attributeValue", id, { before, after }, translations)]);
      return { id, created: input.id === null };
    }, TX_OPTIONS),
  ).catch((error: unknown) => {
    if (error instanceof CatalogError && error.code === "conflict" && !error.reason) throw new CatalogError("validation", { fieldErrors: { key: formError("taken") } });
    throw error;
  });
}

/** Deletes a value that no product spec or variant uses. Returns its attribute id. */
export async function deleteAttributeValue(user: StaffUser, id: number): Promise<{ attributeId: number }> {
  assertAdmin(user);
  return prisma.$transaction(async (tx) => {
    const value = await tx.attributeValue.findUnique({ where: { id }, select: { attributeId: true, key: true, colorHex: true, translations: { select: { locale: true, value: true } } } });
    if (!value) throw new CatalogError("not_found");
    const [productAttributes, variants] = await Promise.all([
      tx.productAttribute.count({ where: { valueId: id } }),
      tx.productVariant.count({ where: { OR: [{ colorValueId: id }, { sizeValueId: id }] } }),
    ]);
    if (productAttributes > 0 || variants > 0) throw new CatalogError("in_use", { usage: { productAttributes, variants } });
    await tx.attributeValue.delete({ where: { id } });
    await writeAdminLog(tx, user, {
      action: "attributeValue.delete",
      entity: "attributeValue",
      entityId: id,
      before: { attributeId: value.attributeId, key: value.key, colorHex: value.colorHex, value: englishOf(value.translations)?.value ?? null },
      after: null,
    });
    return { attributeId: value.attributeId };
  }, TX_OPTIONS);
}

/** New display order of an attribute's values: `ids` must be exactly its value ids (conflict otherwise). */
export async function reorderAttributeValues(user: StaffUser, input: { attributeId: number; ids: readonly number[] }): Promise<void> {
  assertAdmin(user);
  await prisma.$transaction(async (tx) => {
    const attribute = await tx.attribute.findUnique({ where: { id: input.attributeId }, select: { id: true } });
    if (!attribute) throw new CatalogError("not_found");
    const values = await tx.attributeValue.findMany({ where: { attributeId: attribute.id }, orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { id: true, sortOrder: true } });
    const known = new Map(values.map((value) => [value.id, value.sortOrder]));
    const unique = new Set(input.ids);
    if (unique.size !== input.ids.length || unique.size !== known.size || input.ids.some((id) => !known.has(id))) throw new CatalogError("conflict");
    for (const [order, id] of input.ids.entries()) {
      if (known.get(id) !== order) await tx.attributeValue.update({ where: { id }, data: { sortOrder: order } });
    }
    const before = values.map((value) => value.id);
    if (before.join() !== input.ids.join()) {
      await writeAdminLog(tx, user, { action: "attribute.reorder", entity: "attribute", entityId: attribute.id, before: { values: before }, after: { values: [...input.ids] } });
    }
  }, TX_OPTIONS);
}
