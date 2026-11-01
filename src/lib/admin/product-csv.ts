/**
 * Product CSV export and import (SERVER ONLY — imports Prisma).
 *
 *   exportProductsCsv(user, options)                    → { csv, filename, rows }   products.csv or variants.csv
 *   parseExportParams(searchParams, cookieLocale)       → ProductExportOptions       (route handler input)
 *   checkProductImport(user, uploads, { locale })       → ProductImportReport        dry run, writes nothing
 *   commitProductImport(user, uploads, { locale, validOnly }) → re-parses, re-validates and applies
 *                                                          everything in ONE transaction
 *
 * Format: see src/components/admin/products/csv/csv-shared.ts and the import page.
 * Rules (same as the product editor):
 *   - SKU is the key. A new SKU creates a product (needs category_id of a LEAF category, name_en and
 *     base_price; admins also seller_id); an existing SKU updates only the non-empty cells — an empty
 *     cell means "unchanged", so a CSV can never clear a field.
 *   - Money: salePrice is always set (defaults to base_price), sale ≤ base, discountPercent =
 *     round((1 − sale/base) × 100) or null when equal; recomputed only when a price changes.
 *   - images (non-empty) replaces the image list: https://picsum.photos/… or this product's own
 *     /uploads/products/{id}/… files; specs (non-empty) replaces the non-axis specs.
 *   - Translations: a changed value (any locale) is saved with needsReview = false (a person wrote
 *     it); unchanged locales keep their flag. Given slugs must be valid and free; empty slugs of new
 *     rows are generated from that locale's name (brand prefix like the seed) and made unique.
 *   - variants.csv rows are matched by variant_sku (update price / stock / axes) or create a variant
 *     for an existing product or one created by the same import; variants absent from the file are
 *     untouched. A new product without rows in variants.csv gets one default variant (no axes,
 *     stock 0). Facets are re-synced (syncVariantFacets) for every touched product.
 *   - Stock is relative to the export: variants.csv carries a read-only stock_exported column (the
 *     stock at export time). stock = stock_exported → the stock is left as it is, so orders placed
 *     since the export are kept; a changed cell is written only while the store still has
 *     stock_exported (and the commit's UPDATE re-checks it), otherwise the row is an error
 *     (stockChangedSinceExport). A row without a stock_exported value (hand-made file, added row)
 *     sets the stock to the cell, as before.
 *   - Prices: Product.salePrice (cards, sorting, price filter) and the variant prices (what the cart
 *     charges) are separate columns; a product whose resulting sale price is not the price of any of
 *     its resulting variants gets a non-fatal warning (salePriceNotVariantPrice) when the import
 *     changes its sale price or a variant price.
 *   - Seller scope: sellers only reach their own products and variants (another seller's SKU is an
 *     error row that does not say whose); seller_id is ignored for them; unlinked sellers cannot create.
 */
import { Prisma, type Locale } from "@prisma/client";
import {
  CSV_MAX_DELIVERY_DAYS,
  CSV_MAX_FIELD_LENGTH,
  CSV_MAX_FILE_BYTES,
  CSV_MAX_IMAGES,
  CSV_MAX_PRICE,
  CSV_MAX_ROWS,
  CSV_MAX_STOCK,
  CSV_MAX_VARIANTS_PER_PRODUCT,
  CSV_MIN_DELIVERY_DAYS,
  CSV_MIN_PRICE,
  CSV_MONEY_PATTERN,
  IMAGE_SEPARATOR,
  OPTION_ATTRIBUTES,
  PRODUCT_SKU_PATTERN,
  PRODUCT_TRANSLATION_FIELDS,
  VARIANT_COLUMNS,
  VARIANT_SKU_PATTERN,
  canonicalHeader,
  emptyCounts,
  productCsvColumns,
  translationColumn,
  type CsvDelimiterChar,
  type CsvErrorCode,
  type CsvExportDelimiter,
  type CsvFileKind,
  type CsvFileReport,
  type CsvMessage,
  type CsvMessageValues,
  type CsvRowAction,
  type CsvRowReport,
  type CsvWarningCode,
  type OptionAttribute,
  type ProductImportReport,
  type ProductImportSummary,
  type ProductTranslationField,
} from "@/components/admin/products/csv/csv-shared";
import { DEFAULT_LOCALE, LOCALE_CODES, isLocaleCode, type LocaleCode } from "@/config/site";
import { isAdmin, isUnlinkedSeller, productRelationScope, productScope, type StaffUser } from "@/lib/admin/access";
import { compactText, writeAdminLogs, type AdminLogEntry } from "@/lib/admin/audit";
import { isTransactionDeadlock, lockCategoriesForProducts } from "@/lib/admin/catalog";
import { getAdminCategoryIndex, type AdminCategoryInfo } from "@/lib/admin/category-tree";
import { VARIANT_AXIS_ATTRIBUTE_KEYS, syncVariantFacets } from "@/lib/admin/product-facets";
import { defineTableConfig, parseTableParams } from "@/lib/admin/table-params";
import { getEntityDef } from "@/lib/admin/translatable";
import { ensureUniqueSlug } from "@/lib/admin/translations";
import { CsvParseError, detectCsvDelimiter, parseCsvRows, toCsv, type CsvColumn } from "@/lib/csv";
import { fromDbLocale, pickTranslation, toDbLocale } from "@/lib/i18n-db";
import { prisma } from "@/lib/prisma";
import { isValidSlug, normalizeSlugInput, slugify, truncateSlug, withSlugSuffix } from "@/lib/slugify";
import {
  LocalStorage,
  THUMB_SUFFIX,
  UPLOADS_URL_PREFIX,
  deleteUploadedImage,
  getStorage,
  isUploadUrlForEntity,
  isUploadedImageUrl,
  resolveUploadFile,
  thumbUrlFor,
} from "@/lib/storage";

type Db = Prisma.TransactionClient;

const INT_MAX = 2_147_483_647;
const DEFAULT_DELIVERY_DAYS = 3;
/** Rows (header and blank lines included) the parser reads at most before giving up — memory guard. */
const PARSE_ROW_CAP = CSV_MAX_ROWS + 2001;
const QUERY_CHUNK = 1000;

const cents = (value: number): number => Math.round(value * 100);
const round2 = (value: number): number => Math.round(value * 100) / 100;
const toNumber = (value: Prisma.Decimal | number): number => (typeof value === "number" ? value : value.toNumber());

function chunk<T>(items: readonly T[], size = QUERY_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * discountPercent for a base / sale pair (same rule as the product editor's resolvePricing):
 * null without a discount, else round((1 − sale/base) × 100) capped at 99; a discount that
 * rounds to 0 % is stored as null (the card shows no badge).
 */
export function discountPercentOf(basePrice: number, salePrice: number): number | null {
  if (cents(salePrice) >= cents(basePrice) || basePrice <= 0) return null;
  const percent = Math.min(99, Math.round((1 - salePrice / basePrice) * 100));
  return percent > 0 ? percent : null;
}

/** Escapes LIKE wildcards (Prisma passes `contains` values through unescaped). */
const likeValue = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

const col = canonicalHeader;

const FIELD_MAX_LENGTH: Readonly<Record<ProductTranslationField, number>> = Object.fromEntries(
  getEntityDef("product").fields.map((field) => [field.name, field.maxLength]),
) as Record<ProductTranslationField, number>;

const SINGLE_LINE_FIELDS: ReadonlySet<ProductTranslationField> = new Set<ProductTranslationField>(["name", "slug", "metaTitle"]);

/** Cell text as stored: single-line fields lose line breaks, long texts get LF line ends; both trimmed. */
function normalizeText(value: string | null | undefined, field: ProductTranslationField): string {
  if (!value) return "";
  return SINGLE_LINE_FIELDS.has(field) ? value.replace(/[\r\n]+/g, " ").trim() : value.replace(/\r\n?/g, "\n").trim();
}

/** Keeps long cell values readable in the report. */
function excerpt(value: string, max = 80): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

const rowList = (rows: readonly number[]): string => [...new Set(rows)].sort((a, b) => a - b).join(", ");

// ===========================================================================
// Errors
// ===========================================================================

/**
 * Thrown inside the commit transaction when the database changed between the
 * validation and a write (unique slug / SKU taken meanwhile, row left the scope).
 * The transaction rolls back; the action answers `conflict`.
 */
export class ProductImportConflictError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProductImportConflictError";
  }
}

// ===========================================================================
// Reading uploads
// ===========================================================================

export interface CsvUpload {
  /** Original file name (display only). */
  name: string;
  bytes: Uint8Array;
  /** Declared size; lets a too large file be refused without reading it (default bytes.length). */
  size?: number;
}

export interface ProductImportUploads {
  products?: CsvUpload | null;
  variants?: CsvUpload | null;
}

type DecodeResult = { ok: true; text: string } | { ok: false; code: "fileEmpty" | "xlsx" | "binary" | "encoding" };

/**
 * Bytes → text. UTF-8 (with or without BOM) is the format; UTF-16 with a BOM (Excel's
 * "Unicode Text") is accepted too. Excel workbooks and other binary files are recognised
 * so the report can say what to do instead.
 */
export function decodeCsvBytes(bytes: Uint8Array): DecodeResult {
  if (bytes.length === 0) return { ok: false, code: "fileEmpty" };
  const starts = (...sig: number[]) => sig.every((byte, i) => bytes[i] === byte);
  // .xlsx (ZIP) and legacy .xls (OLE2)
  if (starts(0x50, 0x4b, 0x03, 0x04) || starts(0xd0, 0xcf, 0x11, 0xe0)) return { ok: false, code: "xlsx" };
  let text: string;
  try {
    if (starts(0xff, 0xfe)) text = new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
    else if (starts(0xfe, 0xff)) text = new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
    else text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, code: "encoding" };
  }
  if (text.includes("\u0000")) return { ok: false, code: "binary" };
  if (text.replace(/^﻿/, "").trim() === "") return { ok: false, code: "fileEmpty" };
  return { ok: true, text };
}

interface ParsedRecord {
  row: number;
  line: number;
  /** Canonical column → raw cell (after the export's formula escape was undone). */
  values: Map<string, string>;
  /** Fields beyond the header that are not empty. */
  extraCells: number;
}

interface ParsedFile {
  report: CsvFileReport;
  /** Canonical names of the recognised columns present in the header. */
  columns: Set<string>;
  records: ParsedRecord[];
}

const PRODUCT_COLUMNS_CANONICAL = new Set(productCsvColumns(true).map(col));
const VARIANT_COLUMNS_CANONICAL = new Set<string>(VARIANT_COLUMNS.map(col));

function newFileReport(kind: CsvFileKind, fileName: string): CsvFileReport {
  return { kind, fileName: excerpt(fileName, 200), delimiter: null, totalRows: 0, counts: emptyCounts(), messages: [], fatal: false, rows: [] };
}

function fatal(report: CsvFileReport, code: CsvErrorCode, values?: CsvMessageValues): ParsedFile {
  report.fatal = true;
  report.messages.push({ level: "error", code, values });
  return { report, columns: new Set(), records: [] };
}

/** Decodes and parses one upload: header mapping, row numbers, file-level problems. */
export function parseCsvUpload(kind: CsvFileKind, upload: CsvUpload, options: { isAdmin: boolean; maxBytes: number }): ParsedFile {
  const report = newFileReport(kind, upload.name);
  if ((upload.size ?? upload.bytes.length) > options.maxBytes || upload.bytes.length > options.maxBytes) {
    return fatal(report, "fileTooLarge", { max: Math.max(1, Math.round(options.maxBytes / (1024 * 1024))) });
  }
  const decoded = decodeCsvBytes(upload.bytes);
  if (!decoded.ok) return fatal(report, decoded.code);

  const delimiter: CsvDelimiterChar = detectCsvDelimiter(decoded.text);
  report.delimiter = delimiter;
  let rows: { line: number; fields: string[] }[];
  try {
    rows = parseCsvRows(decoded.text, {
      delimiter,
      skipEmptyLines: false,
      maxRows: PARSE_ROW_CAP,
      maxFieldLength: CSV_MAX_FIELD_LENGTH,
      unescapeFormulas: true,
    });
  } catch (error) {
    if (!(error instanceof CsvParseError)) throw error;
    // Positions as text: ICU would group digits ("1,234") in row / line numbers.
    const at = { line: String(error.line), column: String(error.column ?? 1) };
    switch (error.code) {
      case "unterminated_quote":
        return fatal(report, "unterminatedQuote", at);
      case "unexpected_character":
        return fatal(report, "unexpectedCharacter", at);
      case "field_too_long":
        return fatal(report, "fieldTooLong", { ...at, max: CSV_MAX_FIELD_LENGTH });
      case "too_many_rows":
        return fatal(report, "tooManyRows", { max: CSV_MAX_ROWS });
      default:
        return fatal(report, "fileEmpty");
    }
  }

  const isBlank = (fields: readonly string[]) => fields.every((field) => field.trim() === "");
  const headerIndex = rows.findIndex((row) => !isBlank(row.fields));
  if (headerIndex < 0) return fatal(report, "fileEmpty");

  const known = kind === "products" ? PRODUCT_COLUMNS_CANONICAL : VARIANT_COLUMNS_CANONICAL;
  const header = rows[headerIndex].fields;
  const columnAt = new Map<number, string>();
  const columns = new Set<string>();
  const seen = new Set<string>();
  for (const [index, raw] of header.entries()) {
    const name = col(raw);
    if (name === "") continue;
    if (seen.has(name)) return fatal(report, "duplicateColumn", { column: excerpt(raw.trim(), 60) });
    seen.add(name);
    if (!known.has(name)) {
      report.messages.push({ level: "warning", code: "unknownColumn", values: { column: excerpt(raw.trim(), 60) } });
      continue;
    }
    if (name === col("seller_id") && !options.isAdmin) {
      report.messages.push({ level: "info", code: "sellerColumnIgnored" });
      continue;
    }
    columnAt.set(index, name);
    columns.add(name);
  }

  if (kind === "products" && !columns.has(col("sku"))) {
    return fatal(report, seen.has(col("variant_sku")) ? "looksLikeVariants" : "missingColumn", { column: "sku" });
  }
  if (kind === "variants" && !columns.has(col("variant_sku"))) {
    return fatal(report, seen.has(col("sku")) ? "looksLikeProducts" : "missingColumn", { column: "variant_sku" });
  }

  const records: ParsedRecord[] = [];
  for (let i = headerIndex + 1; i < rows.length; i += 1) {
    const { fields, line } = rows[i];
    if (isBlank(fields)) continue;
    const values = new Map<string, string>();
    for (const [index, name] of columnAt) values.set(name, fields[index] ?? "");
    const extraCells = fields.slice(header.length).filter((field) => field.trim() !== "").length;
    // Spreadsheet row = record number (blank rows count, a quoted cell with line breaks does not).
    records.push({ row: i + 1, line, values, extraCells });
  }
  if (records.length > CSV_MAX_ROWS) return fatal(report, "tooManyRows", { max: CSV_MAX_ROWS });
  if (records.length === 0) report.messages.push({ level: "warning", code: "noDataRows" });
  report.totalRows = records.length;
  return { report, columns, records };
}

// ===========================================================================
// Reference data
// ===========================================================================

interface CatalogRefs {
  brandBySlug: Map<string, number>;
  brandSlugById: Map<number, string>;
  categories: Map<number, AdminCategoryInfo>;
  /** Admins only (sellers never pick a seller). */
  sellerIds: Set<number>;
  /** Non-axis attributes by key with their values by key. */
  specAttributes: Map<string, { id: number; values: Map<string, number> }>;
  axisAttributeIds: number[];
  axisKeys: Set<string>;
  colorValues: Map<string, number>;
  optionValues: Record<OptionAttribute, Map<string, number>>;
  /** Every attribute value: id → { attribute key, value key }. */
  valueInfo: Map<number, { attributeKey: string; key: string }>;
}

async function loadCatalogRefs(db: Db, user: StaffUser, locale: LocaleCode): Promise<CatalogRefs> {
  const [brands, categories, sellers, attributes] = await Promise.all([
    db.brand.findMany({ select: { id: true, slug: true } }),
    getAdminCategoryIndex(locale),
    isAdmin(user) ? db.seller.findMany({ select: { id: true } }) : Promise.resolve([]),
    db.attribute.findMany({ select: { id: true, key: true, values: { select: { id: true, key: true } } } }),
  ]);
  const axisKeys = new Set<string>(VARIANT_AXIS_ATTRIBUTE_KEYS);
  const refs: CatalogRefs = {
    brandBySlug: new Map(brands.map((brand) => [brand.slug.toLowerCase(), brand.id])),
    brandSlugById: new Map(brands.map((brand) => [brand.id, brand.slug])),
    categories,
    sellerIds: new Set(sellers.map((seller) => seller.id)),
    specAttributes: new Map(),
    axisAttributeIds: [],
    axisKeys,
    colorValues: new Map(),
    optionValues: { size: new Map(), storage: new Map() },
    valueInfo: new Map(),
  };
  for (const attribute of attributes) {
    const values = new Map(attribute.values.map((value) => [value.key.toLowerCase(), value.id]));
    for (const value of attribute.values) refs.valueInfo.set(value.id, { attributeKey: attribute.key, key: value.key });
    if (axisKeys.has(attribute.key)) {
      refs.axisAttributeIds.push(attribute.id);
      if (attribute.key === "color") refs.colorValues = values;
      else if (attribute.key === "size" || attribute.key === "storage") refs.optionValues[attribute.key] = values;
    } else {
      refs.specAttributes.set(attribute.key.toLowerCase(), { id: attribute.id, values });
    }
  }
  return refs;
}

// ===========================================================================
// Cell parsers
// ===========================================================================

type Parsed<T> = { kind: "empty" } | { kind: "ok"; value: T } | { kind: "invalid" };
const EMPTY = { kind: "empty" } as const;
const INVALID = { kind: "invalid" } as const;
const ok = <T>(value: T): Parsed<T> => ({ kind: "ok", value });

function parseMoneyCell(raw: string): Parsed<number> {
  const value = raw.trim();
  if (value === "") return EMPTY;
  if (!CSV_MONEY_PATTERN.test(value)) return INVALID;
  const amount = round2(Number(value.replace(",", ".")));
  return amount >= CSV_MIN_PRICE && amount <= CSV_MAX_PRICE ? ok(amount) : INVALID;
}

function parseIntCell(raw: string, min: number, max: number): Parsed<number> {
  const value = raw.trim();
  if (value === "") return EMPTY;
  if (!/^\d{1,10}$/.test(value)) return INVALID;
  const n = Number(value);
  return n >= min && n <= max ? ok(n) : INVALID;
}

function parseStatusCell(raw: string): Parsed<boolean> {
  const value = raw.trim().toLowerCase();
  if (value === "") return EMPTY;
  if (value === "active") return ok(true);
  if (value === "inactive") return ok(false);
  return INVALID;
}

const PICSUM_HOST = "picsum.photos";

/** Whether an /uploads URL points at a file that exists (LocalStorage; other storages are trusted). */
async function uploadExists(url: string): Promise<boolean> {
  const storage = getStorage();
  if (!(storage instanceof LocalStorage)) return true;
  const key = storage.keyFromUrl(url);
  if (!key) return false;
  return (await resolveUploadFile(key.split("/"), storage.root)) !== null;
}

/** https://picsum.photos/… (seed / demo images) or one of this product's own uploads (the file must exist). */
async function isAllowedImageUrl(url: string, productId: number | null, existingUrls: ReadonlySet<string>): Promise<boolean> {
  if (url.length > 500 || /[\s"'<>\\`]/.test(url)) return false;
  if (existingUrls.has(url)) return true;
  if (url.startsWith("https://")) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" && parsed.hostname === PICSUM_HOST && parsed.port === "" && !parsed.username && !parsed.password && parsed.pathname.length > 1;
    } catch {
      return false;
    }
  }
  if (url.startsWith(UPLOADS_URL_PREFIX)) {
    if (productId === null || url.endsWith(THUMB_SUFFIX) || !isUploadUrlForEntity(url, "product", productId)) return false;
    return uploadExists(url);
  }
  return false;
}

// ===========================================================================
// Analysis — products
// ===========================================================================

type TranslationRow = Record<ProductTranslationField, string | null> & { needsReview: boolean };

interface ExistingProduct {
  id: number;
  sku: string;
  sellerId: number;
  categoryId: number;
  brandId: number | null;
  basePrice: number;
  salePrice: number;
  discountPercent: number | null;
  deliveryDays: number;
  isActive: boolean;
  translations: Map<LocaleCode, TranslationRow>;
  images: { id: number; url: string; sortOrder: number }[];
  /** Non-axis spec pairs. */
  specs: { attributeId: number; valueId: number }[];
}

interface ProductScalarSet {
  isActive?: boolean;
  categoryId?: number;
  brandId?: number;
  sellerId?: number;
  basePrice?: number;
  salePrice?: number;
  discountPercent?: number | null;
  deliveryDays?: number;
}

interface TranslationPlan {
  locale: LocaleCode;
  /** No row yet for this locale. */
  create: boolean;
  /** Fields to write (create: every given field; update: only the changed ones). */
  values: Partial<Record<ProductTranslationField, string>>;
}

interface ProductPlan {
  kind: "create" | "update";
  row: number;
  sku: string;
  existing: ExistingProduct | null;
  set: ProductScalarSet;
  /** Replacement image list (null = unchanged). */
  images: string[] | null;
  /** Replacement non-axis specs (null = unchanged). */
  specs: { attributeId: number; valueId: number }[] | null;
  translations: TranslationPlan[];
  /** Effective brand slug after the import (prefix of generated slugs). */
  brandSlug: string | null;
  /** Effective sale price after the import (default price of new variants). */
  salePrice: number;
}

interface RowState<P> {
  report: CsvRowReport;
  errors: CsvMessage[];
  notes: CsvMessage[];
  plan: P | null;
  /** Unchanged rows produce no plan but are still valid. */
  changed: boolean;
}

function rowState<P>(row: number, line: number, sku: string): RowState<P> {
  return { report: { row, line, sku, action: "unchanged", changes: [], messages: [] }, errors: [], notes: [], plan: null, changed: false };
}

const addError = <P>(state: RowState<P>, code: CsvErrorCode, values?: CsvMessageValues) => {
  state.errors.push({ level: "error", code, values });
};
const addNote = <P>(state: RowState<P>, level: "warning" | "info", code: CsvWarningCode, values?: CsvMessageValues) => {
  state.notes.push({ level, code, values });
};

async function loadExistingProducts(db: Db, user: StaffUser, ids: number[]): Promise<Map<number, ExistingProduct>> {
  const result = new Map<number, ExistingProduct>();
  for (const part of chunk(ids, 500)) {
    const products = await db.product.findMany({
      where: { AND: [{ id: { in: part } }, productScope(user)] },
      select: {
        id: true,
        sku: true,
        sellerId: true,
        categoryId: true,
        brandId: true,
        basePrice: true,
        salePrice: true,
        discountPercent: true,
        deliveryDays: true,
        isActive: true,
        translations: {
          select: { locale: true, needsReview: true, name: true, slug: true, shortDescription: true, description: true, metaTitle: true, metaDescription: true },
        },
        images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { id: true, url: true, sortOrder: true } },
        attributes: { select: { attributeId: true, valueId: true } },
      },
    });
    for (const product of products) {
      const translations = new Map<LocaleCode, TranslationRow>();
      for (const row of product.translations) {
        translations.set(fromDbLocale(row.locale), {
          needsReview: row.needsReview,
          name: row.name,
          slug: row.slug,
          shortDescription: row.shortDescription,
          description: row.description,
          metaTitle: row.metaTitle,
          metaDescription: row.metaDescription,
        });
      }
      result.set(product.id, {
        id: product.id,
        sku: product.sku,
        sellerId: product.sellerId,
        categoryId: product.categoryId,
        brandId: product.brandId,
        basePrice: toNumber(product.basePrice),
        salePrice: toNumber(product.salePrice),
        discountPercent: product.discountPercent,
        deliveryDays: product.deliveryDays,
        isActive: product.isActive,
        translations,
        images: product.images,
        specs: product.attributes,
      });
    }
  }
  return result;
}

/** Products found by SKU (any seller — only id / seller are read for out-of-scope rows). */
async function findProductsBySku(db: Db, skus: readonly string[]): Promise<Map<string, { id: number; sellerId: number; salePrice: number }>> {
  const found = new Map<string, { id: number; sellerId: number; salePrice: number }>();
  for (const part of chunk([...new Set(skus)])) {
    const rows = await db.product.findMany({ where: { sku: { in: part } }, select: { id: true, sku: true, sellerId: true, salePrice: true } });
    for (const row of rows) found.set(row.sku.toUpperCase(), { id: row.id, sellerId: row.sellerId, salePrice: toNumber(row.salePrice) });
  }
  return found;
}

const inScope = (user: StaffUser, sellerId: number): boolean => isAdmin(user) || (user.sellerId !== null && user.sellerId === sellerId);

interface SlugClaim {
  state: RowState<ProductPlan>;
  locale: LocaleCode;
  slug: string;
  productId: number | null;
  /** The slug equals the product's current slug in that locale. */
  own: boolean;
}

interface ProductsAnalysis {
  states: RowState<ProductPlan>[];
  /** SKU → row state (only rows with a valid, unique SKU). */
  bySku: Map<string, RowState<ProductPlan>>;
}

async function analyzeProducts(db: Db, user: StaffUser, file: ParsedFile, refs: CatalogRefs): Promise<ProductsAnalysis> {
  const has = (column: string) => file.columns.has(col(column));
  const states: RowState<ProductPlan>[] = [];
  const skuRows = new Map<string, number[]>();

  // Pass 1: SKUs (needed for duplicates and the DB lookup).
  const skuOf = new Map<ParsedRecord, string | null>();
  for (const record of file.records) {
    const raw = (record.values.get(col("sku")) ?? "").trim();
    const sku = raw.toUpperCase();
    const valid = sku !== "" && PRODUCT_SKU_PATTERN.test(sku);
    skuOf.set(record, valid ? sku : null);
    if (valid) skuRows.set(sku, [...(skuRows.get(sku) ?? []), record.row]);
  }
  const validSkus = [...skuRows.keys()];
  const found = await findProductsBySku(db, validSkus);
  const ownIds = [...found.values()].filter((product) => inScope(user, product.sellerId)).map((product) => product.id);
  const existing = await loadExistingProducts(db, user, ownIds);
  const claims: SlugClaim[] = [];
  const bySku = new Map<string, RowState<ProductPlan>>();

  for (const record of file.records) {
    const cell = (column: string) => record.values.get(col(column)) ?? "";
    const rawSku = cell("sku").trim();
    const sku = skuOf.get(record) ?? null;
    const state = rowState<ProductPlan>(record.row, record.line, sku ?? excerpt(rawSku, 48));
    states.push(state);
    if (record.extraCells > 0) addError(state, "tooManyCells", { count: record.extraCells });
    if (sku === null) {
      addError(state, rawSku === "" ? "skuRequired" : "invalidSku", { value: excerpt(rawSku, 48) });
      continue;
    }
    // First occurrence: variants.csv rows of a duplicated SKU then report the product row as invalid.
    if (!bySku.has(sku)) bySku.set(sku, state);
    const sameSku = skuRows.get(sku) ?? [];
    if (sameSku.length > 1) {
      addError(state, "duplicateSku", { rows: rowList(sameSku) });
      continue;
    }

    const match = found.get(sku);
    if (match && !inScope(user, match.sellerId)) {
      addError(state, "foreignSku");
      continue;
    }
    const current = match ? (existing.get(match.id) ?? null) : null;
    if (match && !current) {
      // Left the scope between the two queries.
      addError(state, "foreignSku");
      continue;
    }
    const isNew = current === null;
    if (isNew && isUnlinkedSeller(user)) {
      addError(state, "notLinked");
      continue;
    }

    const set: ProductScalarSet = {};
    const changes: string[] = [];
    const change = (column: string) => {
      if (!isNew) changes.push(column);
    };

    // status
    const status = parseStatusCell(cell("status"));
    if (status.kind === "invalid") addError(state, "invalidStatus", { value: excerpt(cell("status").trim(), 40) });
    else if (status.kind === "ok") {
      if (!current || status.value !== current.isActive) {
        set.isActive = status.value;
        change("status");
      }
    } else if (isNew) {
      set.isActive = false;
      addNote(state, "info", "statusDefaulted");
    }

    // category_id
    const categoryCell = cell("category_id").trim();
    const category = parseIntCell(categoryCell, 1, INT_MAX);
    if (category.kind === "invalid") addError(state, "unknownCategory", { value: excerpt(categoryCell, 40) });
    else if (category.kind === "empty") {
      if (isNew) addError(state, "categoryRequired");
    } else {
      const info = refs.categories.get(category.value);
      if (!info) addError(state, "unknownCategory", { value: categoryCell });
      else if (!info.isLeaf) addError(state, "categoryNotLeaf", { value: categoryCell, name: info.path.join(" › ") });
      else {
        if (!info.isActive) addNote(state, "warning", "categoryInactive", { value: categoryCell, name: info.path.join(" › ") });
        if (!current || category.value !== current.categoryId) {
          set.categoryId = category.value;
          change("category_id");
        }
      }
    }

    // brand (slug)
    const brandCell = cell("brand").trim().toLowerCase();
    let brandId = current?.brandId ?? null;
    if (brandCell !== "") {
      const id = refs.brandBySlug.get(brandCell);
      if (id === undefined) addError(state, "unknownBrand", { value: excerpt(cell("brand").trim(), 60) });
      else {
        if (!current || id !== current.brandId) {
          set.brandId = id;
          change("brand");
        }
        brandId = id;
      }
    }

    // seller_id (admins; the column was dropped for sellers)
    if (isAdmin(user)) {
      const sellerCell = cell("seller_id").trim();
      const seller = parseIntCell(sellerCell, 1, INT_MAX);
      if (seller.kind === "invalid" || (seller.kind === "ok" && !refs.sellerIds.has(seller.value))) {
        addError(state, "unknownSeller", { value: excerpt(sellerCell, 40) });
      } else if (seller.kind === "ok") {
        if (!current || seller.value !== current.sellerId) {
          set.sellerId = seller.value;
          change("seller_id");
        }
      } else if (isNew) addError(state, "sellerRequired");
    } else if (isNew && user.sellerId !== null) {
      set.sellerId = user.sellerId;
    }

    // prices
    const base = parseMoneyCell(cell("base_price"));
    const sale = parseMoneyCell(cell("sale_price"));
    const priceValues = { min: CSV_MIN_PRICE, max: CSV_MAX_PRICE };
    if (base.kind === "invalid") addError(state, "invalidPrice", { column: "base_price", value: excerpt(cell("base_price").trim(), 40), ...priceValues });
    if (sale.kind === "invalid") addError(state, "invalidPrice", { column: "sale_price", value: excerpt(cell("sale_price").trim(), 40), ...priceValues });
    if (isNew && base.kind === "empty") addError(state, "basePriceRequired");
    const effectiveBase = base.kind === "ok" ? base.value : (current?.basePrice ?? null);
    const effectiveSale = sale.kind === "ok" ? sale.value : isNew ? effectiveBase : (current?.salePrice ?? null);
    if (base.kind !== "invalid" && sale.kind !== "invalid" && effectiveBase !== null && effectiveSale !== null) {
      if (cents(effectiveSale) > cents(effectiveBase)) {
        addError(state, "saleAboveBase", { sale: effectiveSale, base: effectiveBase });
      } else {
        const baseChanged = !current || cents(effectiveBase) !== cents(current.basePrice);
        const saleChanged = !current || cents(effectiveSale) !== cents(current.salePrice);
        if (baseChanged) {
          set.basePrice = effectiveBase;
          change("base_price");
        }
        if (saleChanged) {
          set.salePrice = effectiveSale;
          change("sale_price");
        }
        if (baseChanged || saleChanged) set.discountPercent = discountPercentOf(effectiveBase, effectiveSale);
      }
    }

    // delivery_days
    const deliveryCell = cell("delivery_days").trim();
    const delivery = parseIntCell(deliveryCell, CSV_MIN_DELIVERY_DAYS, CSV_MAX_DELIVERY_DAYS);
    if (delivery.kind === "invalid") {
      addError(state, "invalidDeliveryDays", { value: excerpt(deliveryCell, 40), min: CSV_MIN_DELIVERY_DAYS, max: CSV_MAX_DELIVERY_DAYS });
    } else if (delivery.kind === "ok") {
      if (!current || delivery.value !== current.deliveryDays) {
        set.deliveryDays = delivery.value;
        change("delivery_days");
      }
    } else if (isNew) set.deliveryDays = DEFAULT_DELIVERY_DAYS;

    // images
    let images: string[] | null = null;
    const imagesCell = cell("images").trim();
    if (imagesCell !== "") {
      const urls = imagesCell
        .split(IMAGE_SEPARATOR)
        .map((url) => url.trim())
        .filter((url) => url !== "");
      const existingUrls = new Set(current?.images.map((image) => image.url) ?? []);
      const seen = new Set<string>();
      let valid = true;
      for (const url of urls) {
        if (seen.has(url)) {
          addError(state, "duplicateImage", { url: excerpt(url) });
          valid = false;
        }
        seen.add(url);
        if (!(await isAllowedImageUrl(url, current?.id ?? null, existingUrls))) {
          addError(state, "invalidImageUrl", { url: excerpt(url) });
          valid = false;
        }
      }
      if (urls.length > CSV_MAX_IMAGES) {
        addError(state, "tooManyImages", { count: urls.length, max: CSV_MAX_IMAGES });
        valid = false;
      }
      if (valid) {
        const before = current?.images.map((image) => image.url) ?? [];
        if (!current || before.length !== urls.length || before.some((url, i) => url !== urls[i])) {
          images = urls;
          change("images");
        }
      }
    }
    if (isNew && (images === null || images.length === 0)) addNote(state, "warning", "noImages");

    // specs
    let specs: { attributeId: number; valueId: number }[] | null = null;
    const specsCell = cell("specs").trim();
    if (specsCell !== "") {
      const pairs = new Map<string, { attributeId: number; valueId: number }>();
      let valid = true;
      for (const part of specsCell.split(";")) {
        const text = part.trim();
        if (text === "") continue;
        const eq = text.indexOf("=");
        const key = eq > 0 ? text.slice(0, eq).trim().toLowerCase() : "";
        const valueKeys = eq > 0 ? text.slice(eq + 1).split(",").map((value) => value.trim().toLowerCase()).filter((value) => value !== "") : [];
        if (key === "" || valueKeys.length === 0) {
          addError(state, "invalidSpec", { part: excerpt(text, 60) });
          valid = false;
          continue;
        }
        if (refs.axisKeys.has(key)) {
          addError(state, "axisAttributeInSpecs", { key });
          valid = false;
          continue;
        }
        const attribute = refs.specAttributes.get(key);
        if (!attribute) {
          addError(state, "unknownAttribute", { key: excerpt(key, 40) });
          valid = false;
          continue;
        }
        for (const valueKey of valueKeys) {
          const valueId = attribute.values.get(valueKey);
          if (valueId === undefined) {
            addError(state, "unknownAttributeValue", { key, value: excerpt(valueKey, 40) });
            valid = false;
          } else pairs.set(`${attribute.id}:${valueId}`, { attributeId: attribute.id, valueId });
        }
      }
      if (valid) {
        const before = new Set((current?.specs ?? []).filter((spec) => !refs.axisAttributeIds.includes(spec.attributeId)).map((spec) => `${spec.attributeId}:${spec.valueId}`));
        const same = before.size === pairs.size && [...pairs.keys()].every((key) => before.has(key));
        if (!current || !same) {
          specs = [...pairs.values()];
          change("specs");
        }
      }
    }

    // translations
    const translations: TranslationPlan[] = [];
    let englishName = current?.translations.get("en")?.name ?? null;
    for (const locale of LOCALE_CODES) {
      const given: Partial<Record<ProductTranslationField, string>> = {};
      for (const { column, field } of PRODUCT_TRANSLATION_FIELDS) {
        const name = translationColumn(column, locale);
        if (!has(name)) continue;
        const value = normalizeText(record.values.get(col(name)), field);
        if (value === "") continue;
        if (value.length > FIELD_MAX_LENGTH[field]) {
          addError(state, "tooLong", { column: name, max: FIELD_MAX_LENGTH[field] });
          continue;
        }
        if (field === "slug" && !isValidSlug(value)) {
          addError(state, "invalidSlug", { column: name, value: excerpt(value, 60), suggestion: (await normalizeSlugInput(value, locale)) || "-" });
          continue;
        }
        given[field] = value;
      }
      if (Object.keys(given).length === 0) continue;
      if (locale === "en" && given.name) englishName = given.name;
      const row = current?.translations.get(locale) ?? null;
      if (given.slug) {
        claims.push({ state, locale, slug: given.slug, productId: current?.id ?? null, own: row?.slug === given.slug });
      }
      if (row) {
        const changed: Partial<Record<ProductTranslationField, string>> = {};
        for (const { column, field } of PRODUCT_TRANSLATION_FIELDS) {
          const value = given[field];
          if (value !== undefined && value !== normalizeText(row[field], field)) {
            changed[field] = value;
            changes.push(translationColumn(column, locale));
          }
        }
        if (Object.keys(changed).length > 0) translations.push({ locale, create: false, values: changed });
      } else if (!given.name) {
        if (!(isNew && locale === "en")) addError(state, "translationNameRequired", { column: translationColumn("name", locale) });
      } else {
        translations.push({ locale, create: true, values: given });
        if (!isNew) for (const { column, field } of PRODUCT_TRANSLATION_FIELDS) if (given[field] !== undefined) changes.push(translationColumn(column, locale));
      }
    }
    if (isNew && !englishName) addError(state, "englishNameRequired");

    state.report.changes = changes;
    const brandSlug = brandId !== null ? (refs.brandSlugById.get(brandId) ?? null) : null;
    const anyChange = !current || Object.keys(set).length > 0 || images !== null || specs !== null || translations.length > 0;
    state.changed = anyChange;
    if (anyChange) {
      state.plan = {
        kind: isNew ? "create" : "update",
        row: record.row,
        sku,
        existing: current,
        set,
        images,
        specs,
        translations,
        brandSlug,
        salePrice: effectiveSale ?? current?.salePrice ?? 0,
      };
    }
  }

  await checkSlugClaims(db, claims);
  return { states, bySku };
}

/** Given slugs: unique within the file (per locale) and not used by another product in the DB. */
async function checkSlugClaims(db: Db, claims: SlugClaim[]): Promise<void> {
  const byLocale = new Map<LocaleCode, SlugClaim[]>();
  for (const claim of claims) byLocale.set(claim.locale, [...(byLocale.get(claim.locale) ?? []), claim]);
  for (const [locale, list] of byLocale) {
    const column = translationColumn("slug", locale);
    // Within the file (a row keeping its own slug is checked against the DB only).
    const bySlug = new Map<string, SlugClaim[]>();
    for (const claim of list) bySlug.set(claim.slug.toLowerCase(), [...(bySlug.get(claim.slug.toLowerCase()) ?? []), claim]);
    for (const group of bySlug.values()) {
      const distinct = new Set(group.map((claim) => claim.state));
      if (distinct.size < 2) continue;
      const rows = rowList(group.map((claim) => claim.state.report.row));
      for (const claim of group) if (!claim.own) addError(claim.state, "duplicateSlug", { column, value: claim.slug, rows });
    }
    // Against the database.
    const owners = new Map<string, number>();
    for (const part of chunk([...bySlug.keys()])) {
      const rows = await db.productTranslation.findMany({ where: { locale: toDbLocale(locale), slug: { in: part } }, select: { productId: true, slug: true } });
      for (const row of rows) owners.set(row.slug.toLowerCase(), row.productId);
    }
    for (const claim of list) {
      const owner = owners.get(claim.slug.toLowerCase());
      if (owner !== undefined && owner !== claim.productId) addError(claim.state, "slugTaken", { column, value: claim.slug });
    }
  }
}

// ===========================================================================
// Analysis — variants
// ===========================================================================

interface VariantPlan {
  kind: "create" | "update";
  row: number;
  sku: string;
  existingId: number | null;
  /** Target product when it already exists. */
  productId: number | null;
  /** Target product created by this import (its SKU). */
  newProductSku: string | null;
  set: { price?: number; stock?: number; colorValueId?: number | null; sizeValueId?: number | null };
  /** Update writing `set.stock`: the stock it was validated against (the commit's UPDATE requires it still). */
  expectedStock: number | null;
}

interface VariantsAnalysis {
  states: RowState<VariantPlan>[];
  /** Product SKUs (upper-case) that have at least one row in variants.csv. */
  productSkusWithRows: Set<string>;
  /** Variant SKUs in the file (lower-case), valid or not. */
  fileSkus: Set<string>;
}

interface ExistingVariant {
  id: number;
  sku: string;
  productId: number;
  productSku: string;
  sellerId: number;
  price: number;
  stock: number;
  colorValueId: number | null;
  sizeValueId: number | null;
}

async function findVariantsBySku(db: Db, skus: readonly string[]): Promise<Map<string, ExistingVariant>> {
  const found = new Map<string, ExistingVariant>();
  for (const part of chunk([...new Set(skus)])) {
    const rows = await db.productVariant.findMany({
      where: { sku: { in: part } },
      select: { id: true, sku: true, productId: true, price: true, stock: true, colorValueId: true, sizeValueId: true, product: { select: { sku: true, sellerId: true } } },
    });
    for (const row of rows) {
      found.set(row.sku.toLowerCase(), {
        id: row.id,
        sku: row.sku,
        productId: row.productId,
        productSku: row.product.sku.toUpperCase(),
        sellerId: row.product.sellerId,
        price: toNumber(row.price),
        stock: row.stock,
        colorValueId: row.colorValueId,
        sizeValueId: row.sizeValueId,
      });
    }
  }
  return found;
}

interface FinalVariant {
  sku: string;
  colorValueId: number | null;
  sizeValueId: number | null;
  /** File row that produces / changes it (null = untouched DB variant). */
  state: RowState<VariantPlan> | null;
}

async function analyzeVariants(db: Db, user: StaffUser, file: ParsedFile, refs: CatalogRefs, products: ProductsAnalysis | null): Promise<VariantsAnalysis> {
  const states: RowState<VariantPlan>[] = [];
  const skuRows = new Map<string, number[]>();
  const productSkusWithRows = new Set<string>();
  const fileSkus = new Set<string>();

  const cellOf = (record: ParsedRecord, column: string) => record.values.get(col(column)) ?? "";
  for (const record of file.records) {
    const sku = cellOf(record, "variant_sku").trim();
    if (sku !== "") fileSkus.add(sku.toLowerCase());
    if (VARIANT_SKU_PATTERN.test(sku)) skuRows.set(sku.toLowerCase(), [...(skuRows.get(sku.toLowerCase()) ?? []), record.row]);
    const productSku = cellOf(record, "product_sku").trim().toUpperCase();
    if (productSku !== "") productSkusWithRows.add(productSku);
  }
  const existingVariants = await findVariantsBySku(db, [...skuRows.keys()]);
  const referencedProducts = await findProductsBySku(db, [...productSkusWithRows].filter((sku) => PRODUCT_SKU_PATTERN.test(sku)));
  const optionAttributeOf = (valueId: number | null): OptionAttribute | null => {
    const key = valueId === null ? null : (refs.valueInfo.get(valueId)?.attributeKey ?? null);
    return key === "size" || key === "storage" ? key : null;
  };

  /** Product key ("id:12" / "new:SKU") → final variant set, for the axis checks. */
  const targets = new Map<string, { productId: number | null; rows: RowState<VariantPlan>[] }>();

  for (const record of file.records) {
    const cell = (column: string) => cellOf(record, column);
    const rawSku = cell("variant_sku").trim();
    const state = rowState<VariantPlan>(record.row, record.line, excerpt(rawSku, 64));
    states.push(state);
    const rawProductSku = cell("product_sku").trim();
    const productSku = rawProductSku.toUpperCase();
    if (rawProductSku !== "") state.report.productSku = excerpt(productSku, 48);
    if (record.extraCells > 0) addError(state, "tooManyCells", { count: record.extraCells });
    if (rawSku === "" || !VARIANT_SKU_PATTERN.test(rawSku)) {
      addError(state, rawSku === "" ? "variantSkuRequired" : "invalidVariantSku", { value: excerpt(rawSku, 64) });
      continue;
    }
    const sameSku = skuRows.get(rawSku.toLowerCase()) ?? [];
    if (sameSku.length > 1) {
      addError(state, "duplicateVariantSku", { rows: rowList(sameSku) });
      continue;
    }
    if (rawProductSku !== "" && !PRODUCT_SKU_PATTERN.test(productSku)) {
      addError(state, "invalidProductSku", { value: excerpt(rawProductSku, 48) });
      continue;
    }

    const current = existingVariants.get(rawSku.toLowerCase()) ?? null;
    let productId: number | null = null;
    let newProductSku: string | null = null;
    let productSalePrice: number | null = null;

    if (current) {
      if (!inScope(user, current.sellerId)) {
        addError(state, "foreignSku");
        continue;
      }
      if (rawProductSku !== "" && productSku !== current.productSku) {
        addError(state, "variantProductMismatch", { value: excerpt(productSku, 48), actual: current.productSku });
        continue;
      }
      state.report.productSku = current.productSku;
      productId = current.productId;
    } else {
      if (rawProductSku === "") {
        addError(state, "productSkuRequired");
        continue;
      }
      const productRow = products?.bySku.get(productSku) ?? null;
      const dbProduct = referencedProducts.get(productSku) ?? null;
      if (dbProduct) {
        if (!inScope(user, dbProduct.sellerId)) {
          addError(state, "foreignSku");
          continue;
        }
        productId = dbProduct.id;
        productSalePrice = dbProduct.salePrice;
      } else if (productRow && (productRow.plan?.kind === "create" || productRow.errors.length > 0)) {
        if (productRow.errors.length > 0) {
          addError(state, "productRowInvalid", { value: productSku, row: String(productRow.report.row) });
          continue;
        }
        newProductSku = productSku;
      } else {
        addError(state, "unknownProduct", { value: excerpt(productSku, 48) });
        continue;
      }
      // The product row of this import decides the effective sale price when it is valid.
      if (productRow && productRow.errors.length === 0 && productRow.plan) productSalePrice = productRow.plan.salePrice;
    }

    const set: VariantPlan["set"] = {};
    const changes: string[] = [];
    const isNew = current === null;

    // color
    const colorCell = cell("color").trim().toLowerCase();
    let colorValueId = current?.colorValueId ?? null;
    if (colorCell !== "") {
      const id = refs.colorValues.get(colorCell);
      if (id === undefined) addError(state, "unknownColor", { value: excerpt(cell("color").trim(), 40) });
      else colorValueId = id;
    }
    // option_attribute + option
    const attributeCell = cell("option_attribute").trim().toLowerCase();
    const optionCell = cell("option").trim().toLowerCase();
    let sizeValueId = current?.sizeValueId ?? null;
    let attribute: OptionAttribute | null = null;
    if (attributeCell !== "") {
      if ((OPTION_ATTRIBUTES as readonly string[]).includes(attributeCell)) attribute = attributeCell as OptionAttribute;
      else addError(state, "invalidOptionAttribute", { value: excerpt(cell("option_attribute").trim(), 40) });
    }
    if (optionCell !== "") {
      const axis = attribute ?? (attributeCell === "" ? optionAttributeOf(current?.sizeValueId ?? null) : null);
      if (axis === null) {
        if (attributeCell === "") addError(state, "optionAttributeRequired");
      } else {
        const id = refs.optionValues[axis].get(optionCell);
        if (id === undefined) addError(state, "unknownOption", { attribute: axis, value: excerpt(cell("option").trim(), 40) });
        else sizeValueId = id;
      }
    } else if (attribute !== null && optionAttributeOf(current?.sizeValueId ?? null) !== attribute) {
      addError(state, "optionRequired", { attribute });
    }
    if (!current || colorValueId !== current.colorValueId) {
      set.colorValueId = colorValueId;
      if (!isNew) changes.push("color");
    }
    if (!current || sizeValueId !== current.sizeValueId) {
      set.sizeValueId = sizeValueId;
      if (!isNew) changes.push(attributeCell !== "" && optionCell === "" ? "option_attribute" : "option");
    }

    // price
    const price = parseMoneyCell(cell("price"));
    if (price.kind === "invalid") {
      addError(state, "invalidPrice", { column: "price", value: excerpt(cell("price").trim(), 40), min: CSV_MIN_PRICE, max: CSV_MAX_PRICE });
    } else if (price.kind === "ok") {
      if (!current || cents(price.value) !== cents(current.price)) {
        set.price = price.value;
        if (!isNew) changes.push("price");
      }
    } else if (isNew) set.price = productSalePrice ?? CSV_MIN_PRICE;

    // stock — relative to stock_exported when the row has one (see the module header)
    const stockCell = cell("stock").trim();
    const stock = parseIntCell(stockCell, 0, CSV_MAX_STOCK);
    const exportedCell = cell("stock_exported").trim();
    const exported = parseIntCell(exportedCell, 0, CSV_MAX_STOCK);
    if (exported.kind === "invalid") addError(state, "invalidStockExported", { value: excerpt(exportedCell, 40) });
    if (stock.kind === "invalid") addError(state, "invalidStock", { value: excerpt(stockCell, 40), max: CSV_MAX_STOCK });
    else if (stock.kind === "ok") {
      if (!current) set.stock = stock.value;
      else if (exported.kind === "ok") {
        // Only a cell the person changed is written, and only while orders have not moved the stock since the export.
        if (stock.value !== exported.value && stock.value !== current.stock) {
          if (current.stock === exported.value) {
            set.stock = stock.value;
            changes.push("stock");
          } else {
            addError(state, "stockChangedSinceExport", { value: stock.value, exported: exported.value, current: current.stock });
          }
        }
      } else if (exported.kind === "empty" && stock.value !== current.stock) {
        // No export baseline (hand-made file or an added row): the cell is the new stock.
        set.stock = stock.value;
        changes.push("stock");
      }
    } else if (isNew) set.stock = 0;

    state.report.changes = changes;
    const anyChange = !current || Object.keys(set).length > 0;
    state.changed = anyChange;
    if (anyChange) {
      state.plan = {
        kind: isNew ? "create" : "update",
        row: record.row,
        sku: current?.sku ?? rawSku,
        existingId: current?.id ?? null,
        productId,
        newProductSku,
        set,
        expectedStock: current && set.stock !== undefined ? current.stock : null,
      };
    }
    const key = productId !== null ? `id:${productId}` : `new:${newProductSku}`;
    const target = targets.get(key) ?? { productId, rows: [] };
    target.rows.push(state);
    targets.set(key, target);
  }

  // Axis checks on the final variant set of every touched product (valid rows only).
  const productIds = [...targets.values()].map((target) => target.productId).filter((id): id is number => id !== null);
  const dbVariants = new Map<number, { id: number; sku: string; colorValueId: number | null; sizeValueId: number | null }[]>();
  for (const part of chunk(productIds)) {
    const rows = await db.productVariant.findMany({ where: { productId: { in: part } }, orderBy: { id: "asc" }, select: { id: true, sku: true, productId: true, colorValueId: true, sizeValueId: true } });
    for (const row of rows) dbVariants.set(row.productId, [...(dbVariants.get(row.productId) ?? []), row]);
  }
  for (const target of targets.values()) {
    // Only rows that change something are judged (and flagged): a product the file leaves as it is
    // keeps whatever variant set it has.
    const changingRows = target.rows.filter((state) => state.errors.length === 0 && state.plan !== null);
    if (changingRows.length === 0) continue;
    const validRows = target.rows.filter((state) => state.errors.length === 0);
    const final = new Map<string, FinalVariant>();
    for (const variant of target.productId !== null ? (dbVariants.get(target.productId) ?? []) : []) {
      final.set(`id:${variant.id}`, { sku: variant.sku, colorValueId: variant.colorValueId, sizeValueId: variant.sizeValueId, state: null });
    }
    for (const state of validRows) {
      const plan = state.plan;
      if (!plan) continue;
      const key = plan.existingId !== null ? `id:${plan.existingId}` : `sku:${plan.sku.toLowerCase()}`;
      const before = final.get(key);
      final.set(key, {
        sku: plan.sku,
        colorValueId: plan.set.colorValueId !== undefined ? plan.set.colorValueId : (before?.colorValueId ?? null),
        sizeValueId: plan.set.sizeValueId !== undefined ? plan.set.sizeValueId : (before?.sizeValueId ?? null),
        state,
      });
    }
    const variants = [...final.values()];
    let problem: { code: CsvErrorCode; values: CsvMessageValues } | null = null;
    const withColor = variants.filter((variant) => variant.colorValueId !== null);
    const withOption = variants.filter((variant) => variant.sizeValueId !== null);
    if (withColor.length > 0 && withColor.length < variants.length) {
      problem = { code: "mixedColor", values: { sku: (variants.find((variant) => variant.colorValueId === null) ?? variants[0]).sku } };
    } else if (withOption.length > 0 && withOption.length < variants.length) {
      problem = { code: "mixedOption", values: { sku: (variants.find((variant) => variant.sizeValueId === null) ?? variants[0]).sku } };
    } else if (new Set(withOption.map((variant) => optionAttributeOf(variant.sizeValueId))).size > 1) {
      const first = optionAttributeOf(withOption[0].sizeValueId);
      problem = { code: "mixedOptionAttribute", values: { sku: (withOption.find((variant) => optionAttributeOf(variant.sizeValueId) !== first) ?? withOption[0]).sku } };
    }
    if (!problem && variants.length > CSV_MAX_VARIANTS_PER_PRODUCT && changingRows.some((state) => state.plan?.kind === "create")) {
      problem = { code: "tooManyVariants", values: { count: variants.length, max: CSV_MAX_VARIANTS_PER_PRODUCT } };
    }
    if (problem) {
      for (const state of changingRows) addError(state, problem.code, problem.values);
      continue;
    }
    const byPair = new Map<string, FinalVariant[]>();
    for (const variant of variants) {
      const pair = `${variant.colorValueId ?? "-"}:${variant.sizeValueId ?? "-"}`;
      byPair.set(pair, [...(byPair.get(pair) ?? []), variant]);
    }
    for (const group of byPair.values()) {
      if (group.length < 2 || !group.some((variant) => variant.state?.plan)) continue;
      for (const variant of group) {
        if (!variant.state?.plan) continue;
        const other = group.find((candidate) => candidate !== variant) ?? group[0];
        addError(variant.state, "duplicateCombination", { sku: other.sku });
      }
    }
  }

  return { states, productSkusWithRows, fileSkus };
}

/**
 * Non-fatal warning (salePriceNotVariantPrice), once per product, when the import changes a
 * product's sale price or one of its variant prices and the resulting sale price (cards, price
 * sort and filter) is not the price of any resulting variant (what the cart charges). Only valid
 * rows count — they are what "import valid rows only" writes. The warning goes on the product's
 * products.csv row when it changes something, else on its first price-changing variants.csv row.
 */
async function warnSalePriceMismatch(db: Db, products: ProductsAnalysis | null, variants: VariantsAnalysis | null): Promise<void> {
  interface Target {
    productId: number | null;
    /** Sale price after the import (null = the stored one). */
    sale: number | null;
    priceTouched: boolean;
    productState: RowState<ProductPlan> | null;
    variantState: RowState<VariantPlan> | null;
    /** Variant key ("id:7" / "sku:abc") → price after the import, for variants of this file. */
    filePrices: Map<string, number>;
  }
  const targets = new Map<string, Target>();
  const targetOf = (key: string, productId: number | null): Target => {
    let target = targets.get(key);
    if (!target) {
      target = { productId, sale: null, priceTouched: false, productState: null, variantState: null, filePrices: new Map() };
      targets.set(key, target);
    }
    return target;
  };

  for (const state of products?.states ?? []) {
    const plan = state.plan;
    if (state.errors.length > 0 || !plan) continue;
    const target = plan.existing ? targetOf(`id:${plan.existing.id}`, plan.existing.id) : targetOf(`new:${plan.sku}`, null);
    target.sale = plan.salePrice;
    target.productState = state;
    if (plan.set.salePrice !== undefined) target.priceTouched = true;
  }
  for (const state of variants?.states ?? []) {
    const plan = state.plan;
    if (state.errors.length > 0 || !plan) continue;
    const target = plan.productId !== null ? targetOf(`id:${plan.productId}`, plan.productId) : targetOf(`new:${plan.newProductSku ?? ""}`, null);
    if (plan.set.price === undefined) continue;
    target.filePrices.set(plan.existingId !== null ? `id:${plan.existingId}` : `sku:${plan.sku.toLowerCase()}`, plan.set.price);
    target.priceTouched = true;
    target.variantState ??= state;
  }

  const checked = [...targets.values()].filter((target) => target.priceTouched);
  const ids = checked.map((target) => target.productId).filter((id): id is number => id !== null);
  const stored = new Map<number, { sale: number; variants: { id: number; price: number }[] }>();
  for (const part of chunk(ids, 500)) {
    const rows = await db.product.findMany({ where: { id: { in: part } }, select: { id: true, salePrice: true, variants: { select: { id: true, price: true } } } });
    for (const row of rows) stored.set(row.id, { sale: toNumber(row.salePrice), variants: row.variants.map((variant) => ({ id: variant.id, price: toNumber(variant.price) })) });
  }

  for (const target of checked) {
    const current = target.productId !== null ? stored.get(target.productId) : undefined;
    const sale = target.sale ?? current?.sale ?? null;
    if (sale === null) continue;
    const prices = new Map<string, number>();
    for (const variant of current?.variants ?? []) prices.set(`id:${variant.id}`, variant.price);
    for (const [key, price] of target.filePrices) prices.set(key, price);
    // A new product without variant rows gets a default variant at its sale price.
    if (prices.size === 0) continue;
    const list = [...prices.values()];
    if (list.some((price) => cents(price) === cents(sale))) continue;
    const min = Math.min(...list);
    const max = Math.max(...list);
    const values = { sale, min, max, single: cents(min) === cents(max) ? "yes" : "no" };
    if (target.productState) addNote(target.productState, "warning", "salePriceNotVariantPrice", values);
    else if (target.variantState) addNote(target.variantState, "warning", "salePriceNotVariantPrice", values);
  }
}

// ===========================================================================
// Analysis — whole import
// ===========================================================================

interface DefaultVariantPlan {
  productSku: string;
  sku: string;
}

interface ImportAnalysis {
  report: ProductImportReport;
  productPlans: ProductPlan[];
  variantPlans: VariantPlan[];
  defaultVariants: DefaultVariantPlan[];
  /** Rows with errors (skipped by "import valid rows only"). */
  errorRows: number;
}

function finalize<P extends { kind: "create" | "update" }>(states: readonly RowState<P>[], report: CsvFileReport): void {
  for (const state of states) {
    const action: CsvRowAction = state.errors.length > 0 ? "error" : state.plan ? state.plan.kind : "unchanged";
    state.report.action = action;
    state.report.messages = [...state.errors, ...state.notes];
    if (action === "create") state.report.changes = [];
    report.counts[action] += 1;
    report.rows.push(state.report);
  }
}

/** Default-variant SKUs for new products without rows in variants.csv: the product SKU, else SKU-1, SKU-2 … */
async function planDefaultVariants(db: Db, skus: string[], fileSkus: Set<string>): Promise<DefaultVariantPlan[]> {
  if (skus.length === 0) return [];
  const candidates = skus.flatMap((sku) => [sku, ...Array.from({ length: 5 }, (_, i) => `${sku}-${i + 1}`)]);
  const taken = new Set<string>(fileSkus);
  for (const part of chunk(candidates)) {
    const rows = await db.productVariant.findMany({ where: { sku: { in: part } }, select: { sku: true } });
    for (const row of rows) taken.add(row.sku.toLowerCase());
  }
  const plans: DefaultVariantPlan[] = [];
  for (const sku of skus) {
    let choice = [sku, ...Array.from({ length: 5 }, (_, i) => `${sku}-${i + 1}`)].find((candidate) => !taken.has(candidate.toLowerCase()));
    // Practically unreachable; a unique fallback keeps the import going.
    if (!choice) choice = `${sku}-${Date.now().toString(36).toUpperCase()}`.slice(0, 64);
    taken.add(choice.toLowerCase());
    plans.push({ productSku: sku, sku: choice });
  }
  return plans;
}

async function analyzeImport(db: Db, user: StaffUser, uploads: ProductImportUploads, locale: LocaleCode, maxBytes: number): Promise<ImportAnalysis> {
  const parse = (kind: CsvFileKind, upload: CsvUpload | null | undefined) => (upload ? parseCsvUpload(kind, upload, { isAdmin: isAdmin(user), maxBytes }) : null);
  const productsFile = parse("products", uploads.products);
  const variantsFile = parse("variants", uploads.variants);
  const fatalFile = Boolean(productsFile?.report.fatal || variantsFile?.report.fatal);

  const refs = await loadCatalogRefs(db, user, locale);
  const products = productsFile && !productsFile.report.fatal ? await analyzeProducts(db, user, productsFile, refs) : null;
  const variants = variantsFile && !variantsFile.report.fatal ? await analyzeVariants(db, user, variantsFile, refs, products) : null;

  // A new product whose variants.csv rows are all invalid would be created without any
  // variant ("import valid rows only"): refuse the product row too.
  if (products && variants) {
    const variantRows = new Map<string, number[]>();
    const validTargets = new Set<string>();
    for (const state of variants.states) {
      const sku = state.report.productSku;
      if (sku) variantRows.set(sku, [...(variantRows.get(sku) ?? []), state.report.row]);
      if (state.errors.length === 0 && state.plan?.newProductSku) validTargets.add(state.plan.newProductSku);
    }
    for (const state of products.states) {
      const plan = state.plan;
      if (state.errors.length > 0 || plan?.kind !== "create" || !variants.productSkusWithRows.has(plan.sku) || validTargets.has(plan.sku)) continue;
      addError(state, "noValidVariants", { rows: rowList(variantRows.get(plan.sku) ?? []) });
    }
  }

  // New products without a single row in variants.csv get one default variant.
  const newSkus = (products?.states ?? [])
    .filter((state) => state.errors.length === 0 && state.plan?.kind === "create" && !(variants?.productSkusWithRows.has(state.plan.sku) ?? false))
    .map((state) => (state.plan as ProductPlan).sku);
  const defaultVariants = await planDefaultVariants(db, newSkus, variants?.fileSkus ?? new Set());
  for (const plan of defaultVariants) {
    const state = products?.bySku.get(plan.productSku);
    if (state) addNote(state, "info", "defaultVariant", { sku: plan.sku });
  }
  await warnSalePriceMismatch(db, products, variants);

  if (productsFile && products) finalize(products.states, productsFile.report);
  if (variantsFile && variants) finalize(variants.states, variantsFile.report);

  const productStates = products?.states ?? [];
  const variantStates = variants?.states ?? [];
  const errorRows = [...productStates, ...variantStates].filter((state) => state.errors.length > 0).length;
  const changeRows = [...productStates, ...variantStates].filter((state) => state.errors.length === 0 && state.plan !== null).length;

  return {
    report: {
      products: productsFile?.report ?? null,
      variants: variantsFile?.report ?? null,
      errorRows,
      changeRows,
      fatal: fatalFile,
      defaultVariants: defaultVariants.length,
    },
    productPlans: productStates.filter((state) => state.errors.length === 0 && state.plan).map((state) => state.plan as ProductPlan),
    variantPlans: variantStates.filter((state) => state.errors.length === 0 && state.plan).map((state) => state.plan as VariantPlan),
    defaultVariants,
    errorRows,
  };
}

export interface ProductImportOptions {
  /** Admin UI locale (category names in messages). */
  locale: LocaleCode;
  /** Per-file byte limit (default CSV_MAX_FILE_BYTES; tests lower it). */
  maxBytes?: number;
}

/** Dry run: the full report, nothing is written. */
export async function checkProductImport(user: StaffUser, uploads: ProductImportUploads, options: ProductImportOptions): Promise<ProductImportReport> {
  const analysis = await analyzeImport(prisma, user, uploads, options.locale, options.maxBytes ?? CSV_MAX_FILE_BYTES);
  return analysis.report;
}

// ===========================================================================
// Commit
// ===========================================================================

export type ProductImportCommit =
  /** productIds: every product created or changed (storefront revalidation). */
  | { committed: true; summary: ProductImportSummary; report: ProductImportReport; productIds: number[] }
  | { committed: false; reason: "fatal" | "errors" | "nothing"; report: ProductImportReport };

const isUniqueViolation = (error: unknown): boolean => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/** Slug generation inside the commit: per-locale reservations so rows of the same file never collide. */
class SlugAllocator {
  private readonly reserved = new Map<LocaleCode, Set<string>>();

  constructor(
    private readonly db: Db,
    plans: readonly ProductPlan[],
  ) {
    for (const plan of plans) for (const translation of plan.translations) if (translation.values.slug) this.reserve(translation.locale, translation.values.slug);
  }

  private set(locale: LocaleCode): Set<string> {
    let set = this.reserved.get(locale);
    if (!set) {
      set = new Set();
      this.reserved.set(locale, set);
    }
    return set;
  }

  reserve(locale: LocaleCode, slug: string): void {
    this.set(locale).add(slug.toLowerCase());
  }

  /** slugify(name) (+ brand prefix, like F3's generateSlug) made unique against the DB and this file. */
  async generate(locale: LocaleCode, name: string, options: { prefix: string | null; excludeId: number | null; fallback: string }): Promise<string> {
    let base = await slugify(name, locale);
    const prefix = options.prefix;
    if (base && prefix && base !== prefix && !base.startsWith(`${prefix}-`)) base = truncateSlug(`${prefix}-${base}`);
    if (!base) base = truncateSlug(await normalizeSlugInput(options.fallback, locale)) || "item";
    const reserved = this.set(locale);
    let candidate = await ensureUniqueSlug("product", locale, base, options.excludeId, this.db);
    for (let n = 2; reserved.has(candidate.toLowerCase()); n += 1) {
      candidate = await ensureUniqueSlug("product", locale, withSlugSuffix(base, n), options.excludeId, this.db);
    }
    reserved.add(candidate.toLowerCase());
    return candidate;
  }
}

/** Prefix for generated slugs: the brand slug when the English slug starts with it (seed style). */
function slugPrefixFor(brandSlug: string | null, englishSlug: string | null): string | null {
  if (!brandSlug) return null;
  if (englishSlug === null) return brandSlug;
  return englishSlug === brandSlug || englishSlug.startsWith(`${brandSlug}-`) ? brandSlug : null;
}

interface TranslationWrite {
  locale: Locale;
  needsReview: boolean;
  name: string;
  slug: string;
  description: string;
  shortDescription: string | null;
  metaTitle: string | null;
  metaDescription: string | null;
}

async function newTranslationRow(
  slugs: SlugAllocator,
  plan: ProductPlan,
  translation: TranslationPlan,
  englishSlug: string | null,
  productId: number | null,
): Promise<TranslationWrite> {
  const values = translation.values;
  const name = values.name ?? "";
  const prefix = translation.locale === "en" ? plan.brandSlug : slugPrefixFor(plan.brandSlug, englishSlug);
  const slug = values.slug ?? (await slugs.generate(translation.locale, name, { prefix, excludeId: productId, fallback: plan.sku.toLowerCase() }));
  return {
    locale: toDbLocale(translation.locale),
    needsReview: false,
    name,
    slug,
    description: values.description ?? "",
    shortDescription: values.shortDescription ?? null,
    metaTitle: values.metaTitle ?? null,
    metaDescription: values.metaDescription ?? null,
  };
}

async function applyProductCreate(tx: Db, plan: ProductPlan, slugs: SlugAllocator): Promise<number> {
  const set = plan.set;
  if (set.sellerId === undefined || set.categoryId === undefined || set.basePrice === undefined || set.salePrice === undefined) {
    throw new Error(`incomplete create plan for ${plan.sku}`);
  }
  // English first: its slug decides the prefix of the generated slugs of the other locales.
  const ordered = [...plan.translations].sort((a, b) => (a.locale === "en" ? -1 : b.locale === "en" ? 1 : 0));
  const rows: TranslationWrite[] = [];
  let englishSlug: string | null = null;
  for (const translation of ordered) {
    const row = await newTranslationRow(slugs, plan, translation, englishSlug, null);
    if (translation.locale === "en") englishSlug = row.slug;
    rows.push(row);
  }
  const product = await tx.product.create({
    data: {
      sku: plan.sku,
      sellerId: set.sellerId,
      categoryId: set.categoryId,
      brandId: set.brandId ?? null,
      basePrice: set.basePrice,
      salePrice: set.salePrice,
      discountPercent: set.discountPercent ?? null,
      deliveryDays: set.deliveryDays ?? DEFAULT_DELIVERY_DAYS,
      isActive: set.isActive ?? false,
    },
    select: { id: true },
  });
  await tx.productTranslation.createMany({ data: rows.map((row) => ({ ...row, productId: product.id })) });
  if (plan.images && plan.images.length > 0) {
    await tx.productImage.createMany({ data: plan.images.map((url, index) => ({ productId: product.id, url, thumbUrl: thumbUrlFor(url), sortOrder: index })) });
  }
  if (plan.specs && plan.specs.length > 0) {
    await tx.productAttribute.createMany({ data: plan.specs.map((spec) => ({ productId: product.id, ...spec })), skipDuplicates: true });
  }
  return product.id;
}

async function applyProductUpdate(tx: Db, user: StaffUser, plan: ProductPlan, slugs: SlugAllocator, axisAttributeIds: number[], removedUploads: { url: string; productId: number }[]): Promise<void> {
  const current = plan.existing;
  if (!current) throw new Error(`update plan without product for ${plan.sku}`);
  const productId = current.id;
  // Scoped write (also bumps updatedAt so editors open elsewhere see the change).
  const updated = await tx.product.updateMany({ where: { AND: [{ id: productId }, productScope(user)] }, data: { ...plan.set, updatedAt: new Date() } });
  if (updated.count !== 1) throw new ProductImportConflictError(`product ${plan.sku} left the scope during the import`);

  let englishSlug = current.translations.get("en")?.slug ?? null;
  const ordered = [...plan.translations].sort((a, b) => (a.locale === "en" ? -1 : b.locale === "en" ? 1 : 0));
  for (const translation of ordered) {
    if (translation.create) {
      const row = await newTranslationRow(slugs, plan, translation, englishSlug, productId);
      if (translation.locale === "en") englishSlug = row.slug;
      await tx.productTranslation.create({ data: { ...row, productId } });
    } else {
      if (translation.locale === "en" && translation.values.slug) englishSlug = translation.values.slug;
      await tx.productTranslation.update({
        where: { productId_locale: { productId, locale: toDbLocale(translation.locale) } },
        data: { ...translation.values, needsReview: false },
      });
    }
  }

  if (plan.images) {
    const keep = new Map<string, { id: number; sortOrder: number }>();
    const remove: { id: number; url: string }[] = [];
    for (const image of current.images) {
      if (plan.images.includes(image.url) && !keep.has(image.url)) keep.set(image.url, image);
      else remove.push(image);
    }
    if (remove.length > 0) {
      await tx.productImage.deleteMany({ where: { productId, id: { in: remove.map((image) => image.id) } } });
      for (const image of remove) if (isUploadedImageUrl(image.url) && !plan.images.includes(image.url)) removedUploads.push({ url: image.url, productId });
    }
    for (const [index, url] of plan.images.entries()) {
      const kept = keep.get(url);
      if (kept) {
        if (kept.sortOrder !== index) await tx.productImage.update({ where: { id: kept.id }, data: { sortOrder: index } });
      } else {
        await tx.productImage.create({ data: { productId, url, thumbUrl: thumbUrlFor(url), sortOrder: index } });
      }
    }
  }

  if (plan.specs) {
    await tx.productAttribute.deleteMany({ where: { productId, attributeId: { notIn: axisAttributeIds } } });
    if (plan.specs.length > 0) {
      await tx.productAttribute.createMany({ data: plan.specs.map((spec) => ({ productId, ...spec })), skipDuplicates: true });
    }
  }
}

// ---------------------------------------------------------------------------
// Audit of a commit: one "product.import" entry per product created or changed
// (main fields, translations by locale, images, specs and variants by SKU — before /
// after of what the files changed), written in the commit's transaction.
// ---------------------------------------------------------------------------

interface VariantAuditValues {
  price: number;
  stock: number;
  colorValueId: number | null;
  sizeValueId: number | null;
}

/** Current values of the variants the commit updates (read before the first variant write). */
async function existingVariantsForAudit(tx: Db, plans: readonly VariantPlan[]): Promise<Map<number, VariantAuditValues>> {
  const ids = plans.flatMap((plan) => (plan.kind === "update" && plan.existingId !== null ? [plan.existingId] : []));
  const found = new Map<number, VariantAuditValues>();
  for (const part of chunk(ids)) {
    const rows = await tx.productVariant.findMany({ where: { id: { in: part } }, select: { id: true, price: true, stock: true, colorValueId: true, sizeValueId: true } });
    for (const row of rows) found.set(row.id, { price: toNumber(row.price), stock: row.stock, colorValueId: row.colorValueId, sizeValueId: row.sizeValueId });
  }
  return found;
}

const specKeys = (specs: readonly { attributeId: number; valueId: number }[]): string[] => specs.map((spec) => `${spec.attributeId}:${spec.valueId}`).sort();

function auditTexts(values: Partial<Record<ProductTranslationField, string | null>>, keys: readonly ProductTranslationField[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const key of keys) out[key] = compactText(values[key] ?? null);
  return out;
}

class ImportAudit {
  private readonly products = new Map<number, { before: Record<string, unknown> | null; after: Record<string, unknown> }>();
  private readonly variants = new Map<number, { before: Record<string, unknown>; after: Record<string, unknown> }>();

  product(id: number, plan: ProductPlan): void {
    const existing = plan.existing;
    const after: Record<string, unknown> = { ...plan.set };
    if (plan.kind === "create" || !existing) {
      after.sku = plan.sku;
      after.translations = Object.fromEntries(plan.translations.map((translation) => [translation.locale, auditTexts(translation.values, Object.keys(translation.values) as ProductTranslationField[])]));
      if (plan.images) after.images = plan.images;
      if (plan.specs) after.specs = specKeys(plan.specs);
      this.products.set(id, { before: null, after });
      return;
    }
    const before: Record<string, unknown> = {};
    for (const key of Object.keys(plan.set) as (keyof ProductScalarSet)[]) before[key] = existing[key];
    if (plan.translations.length > 0) {
      const translationsBefore: Record<string, unknown> = {};
      const translationsAfter: Record<string, unknown> = {};
      for (const translation of plan.translations) {
        const keys = Object.keys(translation.values) as ProductTranslationField[];
        const row = existing.translations.get(translation.locale);
        translationsBefore[translation.locale] = translation.create || !row ? null : auditTexts(row, keys);
        translationsAfter[translation.locale] = auditTexts(translation.values, keys);
      }
      before.translations = translationsBefore;
      after.translations = translationsAfter;
    }
    if (plan.images) {
      before.images = existing.images.map((image) => image.url);
      after.images = plan.images;
    }
    if (plan.specs) {
      before.specs = specKeys(existing.specs);
      after.specs = specKeys(plan.specs);
    }
    this.products.set(id, { before, after });
  }

  variant(productId: number, sku: string, before: VariantAuditValues | null, after: Partial<VariantAuditValues>): void {
    const entry = this.variants.get(productId) ?? { before: {}, after: {} };
    entry.before[sku] = before;
    entry.after[sku] = after;
    this.variants.set(productId, entry);
  }

  /** Every product the commit created or changed. */
  productIds(): number[] {
    return [...new Set([...this.products.keys(), ...this.variants.keys()])].sort((a, b) => a - b);
  }

  entries(): AdminLogEntry[] {
    return this.productIds().map((id) => {
      const product = this.products.get(id);
      const variants = this.variants.get(id);
      const before = product ? product.before : {};
      const after: Record<string, unknown> = product ? { ...product.after } : {};
      if (variants) {
        if (before) before.variants = variants.before;
        after.variants = variants.after;
      }
      return { action: "product.import", entity: "product", entityId: id, before, after };
    });
  }
}

/**
 * Re-parses and re-validates the files inside one transaction and applies every valid
 * change. With errors (and `validOnly` false) or a fatal file nothing is written.
 * Throws ProductImportConflictError when the database changed meanwhile. Audited as
 * "product.import" (one entry per product + a summary entry without entityId).
 */
export async function commitProductImport(
  user: StaffUser,
  uploads: ProductImportUploads,
  options: ProductImportOptions & { validOnly: boolean },
): Promise<ProductImportCommit> {
  const removedUploads: { url: string; productId: number }[] = [];
  let outcome: ProductImportCommit;
  try {
    outcome = await prisma.$transaction(
      async (tx): Promise<ProductImportCommit> => {
        const analysis = await analyzeImport(tx, user, uploads, options.locale, options.maxBytes ?? CSV_MAX_FILE_BYTES);
        const { report } = analysis;
        if (report.fatal) return { committed: false, reason: "fatal", report };
        if (analysis.errorRows > 0 && !options.validOnly) return { committed: false, reason: "errors", report };
        if (report.changeRows === 0) return { committed: false, reason: "nothing", report };

        // Products live on leaves (as in saveProductAs): share-lock the category rows, which excludes a
        // concurrent tree write, and re-check every category a created or re-categorised product gets
        // against that locking read (the analysis above used a plain snapshot).
        const targetCategories = new Set<number>();
        for (const plan of analysis.productPlans) if (plan.set.categoryId !== undefined) targetCategories.add(plan.set.categoryId);
        if (targetCategories.size > 0) {
          const states = await lockCategoriesForProducts(tx, targetCategories);
          const changed = [...states].filter(([, state]) => state !== "leaf").map(([id]) => id);
          if (changed.length > 0) throw new ProductImportConflictError(`categories ${changed.join(",")} are no longer leaves`);
        }

        const refs = await tx.attribute.findMany({ where: { key: { in: [...VARIANT_AXIS_ATTRIBUTE_KEYS] } }, select: { id: true } });
        const axisAttributeIds = refs.map((attribute) => attribute.id);
        const slugs = new SlugAllocator(tx, analysis.productPlans);
        const createdIds = new Map<string, number>();
        const salePriceBySku = new Map<string, number>();
        const touched = new Set<number>();
        const summary: ProductImportSummary = {
          productsCreated: 0,
          productsUpdated: 0,
          variantsCreated: 0,
          variantsUpdated: 0,
          defaultVariants: 0,
          skippedRows: analysis.errorRows,
        };

        // Audit: one "product.import" entry per created / changed product (+ a summary entry).
        const audit = new ImportAudit();
        const variantsBefore = await existingVariantsForAudit(tx, analysis.variantPlans);

        for (const plan of analysis.productPlans) {
          if (plan.kind === "create") {
            const id = await applyProductCreate(tx, plan, slugs);
            createdIds.set(plan.sku, id);
            salePriceBySku.set(plan.sku, plan.salePrice);
            touched.add(id);
            summary.productsCreated += 1;
            audit.product(id, plan);
          } else {
            await applyProductUpdate(tx, user, plan, slugs, axisAttributeIds, removedUploads);
            summary.productsUpdated += 1;
            if (plan.existing) audit.product(plan.existing.id, plan);
          }
        }

        for (const plan of analysis.defaultVariants) {
          const productId = createdIds.get(plan.productSku);
          if (productId === undefined) continue;
          const price = salePriceBySku.get(plan.productSku) ?? CSV_MIN_PRICE;
          await tx.productVariant.create({ data: { productId, sku: plan.sku, price, stock: 0 } });
          summary.defaultVariants += 1;
          audit.variant(productId, plan.sku, null, { price, stock: 0, colorValueId: null, sizeValueId: null });
        }

        for (const plan of analysis.variantPlans) {
          if (plan.kind === "update") {
            if (plan.existingId === null || plan.productId === null) throw new Error(`update plan without variant for ${plan.sku}`);
            // A stock write also requires the stock it was validated against: an order placed while the
            // import runs makes it a conflict instead of being overwritten.
            const stockGuard: Prisma.ProductVariantWhereInput[] = plan.expectedStock !== null ? [{ stock: plan.expectedStock }] : [];
            const updated = await tx.productVariant.updateMany({ where: { AND: [{ id: plan.existingId }, productRelationScope(user), ...stockGuard] }, data: plan.set });
            if (updated.count !== 1) throw new ProductImportConflictError(`variant ${plan.sku} left the scope or its stock changed during the import`);
            touched.add(plan.productId);
            summary.variantsUpdated += 1;
            const before = variantsBefore.get(plan.existingId) ?? null;
            audit.variant(plan.productId, plan.sku, before, { ...(before ?? {}), ...plan.set });
          } else {
            const productId = plan.productId ?? (plan.newProductSku ? createdIds.get(plan.newProductSku) : undefined);
            if (productId === undefined) throw new ProductImportConflictError(`no product for variant ${plan.sku}`);
            const data = {
              price: plan.set.price ?? CSV_MIN_PRICE,
              stock: plan.set.stock ?? 0,
              colorValueId: plan.set.colorValueId ?? null,
              sizeValueId: plan.set.sizeValueId ?? null,
            };
            await tx.productVariant.create({ data: { productId, sku: plan.sku, ...data } });
            touched.add(productId);
            summary.variantsCreated += 1;
            audit.variant(productId, plan.sku, null, data);
          }
        }

        for (const productId of touched) await syncVariantFacets(tx, productId);
        await writeAdminLogs(tx, user, [
          ...audit.entries(),
          { action: "product.import", entity: "product", entityId: null, before: null, after: { ...summary, validOnly: options.validOnly } },
        ]);
        return { committed: true, summary, report, productIds: audit.productIds() };
      },
      { timeout: 120_000, maxWait: 15_000 },
    );
  } catch (error) {
    if (isUniqueViolation(error)) throw new ProductImportConflictError("a unique value was taken during the import", { cause: error });
    if (isTransactionDeadlock(error)) throw new ProductImportConflictError("the import deadlocked with another write", { cause: error });
    throw error;
  }

  if (outcome.committed) {
    for (const { url, productId } of removedUploads) {
      try {
        await deleteUploadedImage(url, { scope: { kind: "product", entityId: productId } });
      } catch (error) {
        console.warn(`[product-csv] could not delete ${url}:`, error);
      }
    }
  }
  return outcome;
}

// ===========================================================================
// Export
// ===========================================================================

/** URL filters of the export — the same names and formats as the products table. */
export const PRODUCT_EXPORT_TABLE = defineTableConfig({
  sortable: ["sku"],
  defaultSort: { id: "sku", desc: false },
  filters: {
    category: { type: "int" },
    brand: { type: "int", multiple: true },
    status: { type: "enum", values: ["active", "inactive"] },
    seller: { type: "int", multiple: true },
  },
});

export interface ProductExportOptions {
  file: CsvFileKind;
  delimiter: CsvExportDelimiter;
  /** Category paths and name search (English fallback). */
  locale: LocaleCode;
  /** Header plus at most 3 rows. */
  template: boolean;
  q: string;
  categoryId: number | null;
  brandIds: number[];
  status: "active" | "inactive" | null;
  /** Admins only (ignored for sellers). */
  sellerIds: number[];
}

/**
 * Query string of GET /api/admin/products/export → options. `brand` / `seller` may be
 * repeated or comma-separated; unknown values are dropped (parseTableParams rules).
 * The locale comes from `locale`, else the NEXT_LOCALE cookie, else English.
 */
export function parseExportParams(searchParams: URLSearchParams, cookieLocale: string | null | undefined): ProductExportOptions {
  const record: Record<string, string> = {};
  for (const key of ["q", "category", "status"] as const) {
    const value = searchParams.get(key);
    if (value !== null) record[key] = value;
  }
  for (const key of ["brand", "seller"] as const) {
    const values = searchParams.getAll(key).flatMap((value) => value.split(",")).map((value) => value.trim()).filter((value) => value !== "");
    if (values.length > 0) record[key] = values.join(",");
  }
  const table = parseTableParams(record, PRODUCT_EXPORT_TABLE);
  const requestedLocale = searchParams.get("locale");
  const locale = requestedLocale && isLocaleCode(requestedLocale) ? requestedLocale : cookieLocale && isLocaleCode(cookieLocale) ? cookieLocale : DEFAULT_LOCALE;
  return {
    file: searchParams.get("file") === "variants" ? "variants" : "products",
    delimiter: searchParams.get("delimiter") === "semicolon" ? "semicolon" : "comma",
    locale,
    template: searchParams.get("template") === "1",
    q: table.q,
    categoryId: table.filters.category,
    brandIds: table.filters.brand,
    status: table.filters.status,
    sellerIds: table.filters.seller,
  };
}

function descendantsOf(categories: Map<number, AdminCategoryInfo>, rootId: number): number[] {
  const children = new Map<number, number[]>();
  for (const info of categories.values()) {
    if (info.parentId !== null) children.set(info.parentId, [...(children.get(info.parentId) ?? []), info.id]);
  }
  const ids: number[] = [];
  const seen = new Set<number>();
  const queue = categories.has(rootId) ? [rootId] : [];
  while (queue.length > 0) {
    const id = queue.shift() as number;
    // Guard against a corrupt (cyclic) tree: never visit a category twice.
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    queue.push(...(children.get(id) ?? []));
  }
  return ids;
}

function exportWhere(user: StaffUser, options: ProductExportOptions, categories: Map<number, AdminCategoryInfo>): Prisma.ProductWhereInput {
  const and: Prisma.ProductWhereInput[] = [productScope(user)];
  if (options.q !== "") {
    // Same matching as the products table (src/lib/admin/products.ts): SKU, variant SKU, name, "#id".
    const value = likeValue(options.q);
    const locales = [...new Set([toDbLocale(options.locale), toDbLocale(DEFAULT_LOCALE)])];
    const or: Prisma.ProductWhereInput[] = [
      { sku: { contains: value } },
      { variants: { some: { sku: { contains: value } } } },
      { translations: { some: { locale: { in: locales }, name: { contains: value } } } },
    ];
    const idMatch = /^#?(\d{1,10})$/.exec(options.q);
    if (idMatch && Number(idMatch[1]) <= INT_MAX) or.push({ id: Number(idMatch[1]) });
    and.push({ OR: or });
  }
  if (options.categoryId !== null) and.push({ categoryId: { in: descendantsOf(categories, options.categoryId) } });
  if (options.brandIds.length > 0) and.push({ brandId: { in: options.brandIds } });
  if (options.status !== null) and.push({ isActive: options.status === "active" });
  if (isAdmin(user) && options.sellerIds.length > 0) and.push({ sellerId: { in: options.sellerIds } });
  return { AND: and };
}

/** Money for the chosen separator: "4.99" (comma files) or "4,99" (semicolon files, Excel with decimal comma). */
function moneyCell(value: Prisma.Decimal | number, delimiter: CsvExportDelimiter): string {
  const text = String(round2(toNumber(value)));
  return delimiter === "semicolon" ? text.replace(".", ",") : text;
}

function utcDate(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export interface ProductExportResult {
  csv: string;
  filename: string;
  rows: number;
}

/** products.csv / variants.csv for the user's scope and filters (UTF-8 with BOM). */
export async function exportProductsCsv(user: StaffUser, options: ProductExportOptions): Promise<ProductExportResult> {
  const categories = await getAdminCategoryIndex(options.locale);
  const where = exportWhere(user, options, categories);
  const ordered = await prisma.product.findMany({ where, orderBy: [{ sku: "asc" }, { id: "asc" }], select: { id: true }, ...(options.template ? { take: 3 } : {}) });
  const ids = ordered.map((product) => product.id);
  const delimiter = options.delimiter === "semicolon" ? ";" : ",";
  const filename = `${options.file}-${options.template ? "template" : utcDate()}.csv`;

  if (options.file === "variants") {
    const rows: { productSku: string; sku: string; color: string; optionAttribute: string; option: string; price: string; stock: number }[] = [];
    const attributeKeys = await prisma.attributeValue.findMany({ select: { id: true, key: true, attribute: { select: { key: true } } } });
    const valueInfo = new Map(attributeKeys.map((value) => [value.id, { key: value.key, attribute: value.attribute.key }]));
    for (const part of chunk(ids, 500)) {
      const products = await prisma.product.findMany({
        where: { AND: [{ id: { in: part } }, productScope(user)] },
        select: { id: true, sku: true, variants: { orderBy: { id: "asc" }, select: { sku: true, price: true, stock: true, colorValueId: true, sizeValueId: true } } },
      });
      const byId = new Map(products.map((product) => [product.id, product]));
      for (const id of part) {
        const product = byId.get(id);
        if (!product) continue;
        for (const variant of product.variants) {
          const color = variant.colorValueId !== null ? valueInfo.get(variant.colorValueId) : undefined;
          const option = variant.sizeValueId !== null ? valueInfo.get(variant.sizeValueId) : undefined;
          rows.push({
            productSku: product.sku,
            sku: variant.sku,
            color: color?.key ?? "",
            optionAttribute: option?.attribute ?? "",
            option: option?.key ?? "",
            price: moneyCell(variant.price, options.delimiter),
            stock: variant.stock,
          });
        }
      }
    }
    const columns: CsvColumn<(typeof rows)[number]>[] = [
      { header: "product_sku", value: (row) => row.productSku },
      { header: "variant_sku", value: (row) => row.sku },
      { header: "color", value: (row) => row.color },
      { header: "option_attribute", value: (row) => row.optionAttribute },
      { header: "option", value: (row) => row.option },
      { header: "price", value: (row) => row.price },
      { header: "stock", value: (row) => row.stock },
      // Read-only baseline: the import leaves the stock alone when the stock cell still equals it.
      { header: "stock_exported", value: (row) => row.stock },
    ];
    return { csv: toCsv(rows, columns, { bom: true, delimiter }), filename, rows: rows.length };
  }

  const includeSeller = isAdmin(user);
  const [brands, attributes] = await Promise.all([
    prisma.brand.findMany({ select: { id: true, slug: true } }),
    prisma.attribute.findMany({ select: { id: true, key: true, sortOrder: true, values: { select: { id: true, key: true, sortOrder: true } } } }),
  ]);
  const brandSlug = new Map(brands.map((brand) => [brand.id, brand.slug]));
  const axis = new Set<string>(VARIANT_AXIS_ATTRIBUTE_KEYS);
  const specInfo = new Map<number, { attribute: string; attributeOrder: number; value: string; valueOrder: number }>();
  for (const attribute of attributes) {
    if (axis.has(attribute.key)) continue;
    for (const value of attribute.values) specInfo.set(value.id, { attribute: attribute.key, attributeOrder: attribute.sortOrder, value: value.key, valueOrder: value.sortOrder });
  }

  type ExportRow = {
    sku: string;
    isActive: boolean;
    categoryId: number;
    brandId: number | null;
    sellerId: number;
    basePrice: string;
    salePrice: string;
    deliveryDays: number;
    images: string;
    specs: string;
    translations: Map<LocaleCode, Record<ProductTranslationField, string | null>>;
  };
  const rows: ExportRow[] = [];
  for (const part of chunk(ids, 500)) {
    const products = await prisma.product.findMany({
      where: { AND: [{ id: { in: part } }, productScope(user)] },
      select: {
        id: true,
        sku: true,
        isActive: true,
        categoryId: true,
        brandId: true,
        sellerId: true,
        basePrice: true,
        salePrice: true,
        deliveryDays: true,
        images: { orderBy: [{ sortOrder: "asc" }, { id: "asc" }], select: { url: true } },
        attributes: { select: { valueId: true } },
        translations: { select: { locale: true, name: true, slug: true, shortDescription: true, description: true, metaTitle: true, metaDescription: true } },
      },
    });
    const byId = new Map(products.map((product) => [product.id, product]));
    for (const id of part) {
      const product = byId.get(id);
      if (!product) continue;
      const specs = product.attributes
        .map((attribute) => specInfo.get(attribute.valueId))
        .filter((info): info is NonNullable<typeof info> => info !== undefined)
        .sort((a, b) => a.attributeOrder - b.attributeOrder || a.attribute.localeCompare(b.attribute) || a.valueOrder - b.valueOrder || a.value.localeCompare(b.value))
        .map((info) => `${info.attribute}=${info.value}`)
        .join(";");
      const translations = new Map<LocaleCode, Record<ProductTranslationField, string | null>>();
      for (const row of product.translations) translations.set(fromDbLocale(row.locale), row);
      rows.push({
        sku: product.sku,
        isActive: product.isActive,
        categoryId: product.categoryId,
        brandId: product.brandId,
        sellerId: product.sellerId,
        basePrice: moneyCell(product.basePrice, options.delimiter),
        salePrice: moneyCell(product.salePrice, options.delimiter),
        deliveryDays: product.deliveryDays,
        images: product.images.map((image) => image.url).join(IMAGE_SEPARATOR),
        specs,
        translations,
      });
    }
  }

  const columns: CsvColumn<ExportRow>[] = [
    { header: "sku", value: (row) => row.sku },
    { header: "status", value: (row) => (row.isActive ? "active" : "inactive") },
    { header: "category_id", value: (row) => row.categoryId },
    { header: "category_path", value: (row) => categories.get(row.categoryId)?.path.join(" > ") ?? "" },
    { header: "brand", value: (row) => (row.brandId !== null ? (brandSlug.get(row.brandId) ?? "") : "") },
    ...(includeSeller ? [{ header: "seller_id", value: (row: ExportRow) => row.sellerId }] : []),
    { header: "base_price", value: (row) => row.basePrice },
    { header: "sale_price", value: (row) => row.salePrice },
    { header: "delivery_days", value: (row) => row.deliveryDays },
    { header: "images", value: (row) => row.images },
    { header: "specs", value: (row) => row.specs },
  ];
  for (const locale of LOCALE_CODES) {
    for (const { column, field } of PRODUCT_TRANSLATION_FIELDS) {
      columns.push({ header: translationColumn(column, locale), value: (row) => row.translations.get(locale)?.[field] ?? "" });
    }
  }
  return { csv: toCsv(rows, columns, { bom: true, delimiter }), filename, rows: rows.length };
}

// ===========================================================================
// Reference data for the import page
// ===========================================================================

export interface ProductCsvReference {
  categories: { id: number; path: string; isActive: boolean }[];
  brands: { slug: string; name: string }[];
  /** Spec attributes (non-axis) with their value keys. */
  specAttributes: { key: string; name: string; values: { key: string; name: string }[] }[];
  colors: { key: string; name: string }[];
  options: Record<OptionAttribute, { key: string; name: string }[]>;
  /** Admins only. */
  sellers: { id: number; name: string }[];
}

/** Keys and ids an admin needs to fill a CSV (leaf categories, brand slugs, attribute keys, sellers). */
export async function getProductCsvReference(user: StaffUser, locale: LocaleCode): Promise<ProductCsvReference> {
  const filter = { locale: { in: [...new Set([toDbLocale(locale), toDbLocale(DEFAULT_LOCALE)])] } };
  const [categories, brands, attributes, sellers] = await Promise.all([
    getAdminCategoryIndex(locale),
    prisma.brand.findMany({ orderBy: { slug: "asc" }, select: { slug: true, translations: { where: filter, select: { locale: true, name: true } } } }),
    prisma.attribute.findMany({
      orderBy: [{ sortOrder: "asc" }, { key: "asc" }],
      select: {
        key: true,
        translations: { where: filter, select: { locale: true, name: true } },
        values: { orderBy: [{ sortOrder: "asc" }, { key: "asc" }], select: { key: true, translations: { where: filter, select: { locale: true, value: true } } } },
      },
    }),
    isAdmin(user) ? prisma.seller.findMany({ orderBy: { id: "asc" }, select: { id: true, translations: { where: filter, select: { locale: true, name: true } } } }) : Promise.resolve([]),
  ]);
  const values = (list: (typeof attributes)[number]["values"]) => list.map((value) => ({ key: value.key, name: pickTranslation(value.translations, locale)?.value ?? value.key }));
  const axis = new Set<string>(VARIANT_AXIS_ATTRIBUTE_KEYS);
  const byKey = new Map(attributes.map((attribute) => [attribute.key, attribute]));
  return {
    categories: [...categories.values()]
      .filter((info) => info.isLeaf)
      .map((info) => ({ id: info.id, path: info.path.join(" › "), isActive: info.isActive }))
      .sort((a, b) => a.path.localeCompare(b.path, locale)),
    brands: brands.map((brand) => ({ slug: brand.slug, name: pickTranslation(brand.translations, locale)?.name ?? brand.slug })),
    specAttributes: attributes
      .filter((attribute) => !axis.has(attribute.key))
      .map((attribute) => ({ key: attribute.key, name: pickTranslation(attribute.translations, locale)?.name ?? attribute.key, values: values(attribute.values) })),
    colors: values(byKey.get("color")?.values ?? []),
    options: { size: values(byKey.get("size")?.values ?? []), storage: values(byKey.get("storage")?.values ?? []) },
    sellers: sellers.map((seller) => ({ id: seller.id, name: pickTranslation(seller.translations, locale)?.name ?? `#${seller.id}` })),
  };
}
