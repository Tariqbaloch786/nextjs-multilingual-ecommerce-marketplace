/**
 * Product CSV import / export — shared contract (CLIENT-SAFE: no server imports).
 *
 * Used by the export route (src/app/api/admin/products/export/route.ts), the import
 * logic (src/lib/admin/product-csv.ts), the import actions
 * (src/actions/admin/product-csv.ts) and the import page UI in this folder.
 *
 * Two files, SKU is the key:
 *   products.csv  sku, status, category_id, category_path (read-only), brand, seller_id (admins),
 *                 base_price, sale_price, delivery_days, images, specs, then per locale (LOCALE_CODES order)
 *                 name_<code>, slug_<code>, short_description_<code>, description_<code>,
 *                 meta_title_<code>, meta_description_<code>
 *   variants.csv  product_sku, variant_sku, color, option_attribute, option, price, stock,
 *                 stock_exported (read-only: the stock when the file was exported)
 *
 * Header names are matched case-insensitively and "-" / "_" are interchangeable
 * (`name_pt-BR` = `NAME_PT_BR`). Unknown columns are ignored with a warning.
 *
 * Stock of an existing variant is relative to stock_exported, so re-importing an older export
 * never undoes the units sold since: stock = stock_exported → unchanged (whatever the store has
 * now); a changed cell is written while the store still has stock_exported, else the row is an
 * error (stockChangedSinceExport). Rows without a stock_exported value (hand-made files, added
 * rows) set the stock to the cell.
 */
import { LOCALE_CODES, type LocaleCode } from "@/config/site";

/** Upload limit per file (bytes). */
export const CSV_MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Data rows per file (the header and blank rows do not count). */
export const CSV_MAX_ROWS = 5000;
/** Longest single cell the parser accepts (product descriptions are limited to 16,000). */
export const CSV_MAX_FIELD_LENGTH = 20_000;
/** Images per product (same as the product editor's uploader). */
export const CSV_MAX_IMAGES = 20;
/** Product SKU (input is trimmed and upper-cased first). */
export const PRODUCT_SKU_PATTERN = /^[A-Z0-9-]{3,40}$/;
/** Variant SKU: case is kept (seeded variant SKUs look like "DRESS-0001-brown-l"); compared case-insensitively. */
export const VARIANT_SKU_PATTERN = /^[A-Za-z0-9-]{3,64}$/;
/** Money cells: digits with an optional "." or "," and at most two decimals (no thousands separators). */
export const CSV_MONEY_PATTERN = /^\d{1,7}(?:[.,]\d{1,2})?$/;
export const CSV_MIN_PRICE = 0.01;
export const CSV_MAX_PRICE = 1_000_000;
export const CSV_MIN_DELIVERY_DAYS = 1;
export const CSV_MAX_DELIVERY_DAYS = 60;
export const CSV_MAX_STOCK = 100_000;
/** Variants per product (same cap as the product editor). */
export const CSV_MAX_VARIANTS_PER_PRODUCT = 200;
/** Separator between image URLs in the `images` cell. */
export const IMAGE_SEPARATOR = "|";
/** Second-axis attributes a variant may use (`option_attribute`). */
export const OPTION_ATTRIBUTES = ["size", "storage"] as const;
export type OptionAttribute = (typeof OPTION_ATTRIBUTES)[number];

export const CSV_FILE_KINDS = ["products", "variants"] as const;
export type CsvFileKind = (typeof CSV_FILE_KINDS)[number];

/** Export separators: "semicolon" also writes decimal commas (what Excel expects in de / fr / ru / es / pt-BR). */
export const CSV_EXPORT_DELIMITERS = ["comma", "semicolon"] as const;
export type CsvExportDelimiter = (typeof CSV_EXPORT_DELIMITERS)[number];

/** Locales whose Excel uses ";" as the list separator (decimal comma) — the default separator for those admins. */
const SEMICOLON_LOCALES: readonly LocaleCode[] = ["pt-BR", "ru", "es", "de", "fr"];
export function defaultExportDelimiter(locale: LocaleCode): CsvExportDelimiter {
  return SEMICOLON_LOCALES.includes(locale) ? "semicolon" : "comma";
}

/** Translatable product fields: CSV column prefix → ProductTranslation column. */
export const PRODUCT_TRANSLATION_FIELDS = [
  { column: "name", field: "name" },
  { column: "slug", field: "slug" },
  { column: "short_description", field: "shortDescription" },
  { column: "description", field: "description" },
  { column: "meta_title", field: "metaTitle" },
  { column: "meta_description", field: "metaDescription" },
] as const;
export type ProductTranslationField = (typeof PRODUCT_TRANSLATION_FIELDS)[number]["field"];
export type ProductTranslationColumn = (typeof PRODUCT_TRANSLATION_FIELDS)[number]["column"];

/** Fixed columns of products.csv in export order (`seller_id` only for admins). */
export const PRODUCT_BASE_COLUMNS = [
  "sku",
  "status",
  "category_id",
  "category_path",
  "brand",
  "seller_id",
  "base_price",
  "sale_price",
  "delivery_days",
  "images",
  "specs",
] as const;
export type ProductBaseColumn = (typeof PRODUCT_BASE_COLUMNS)[number];

export const VARIANT_COLUMNS = ["product_sku", "variant_sku", "color", "option_attribute", "option", "price", "stock", "stock_exported"] as const;
export type VariantColumn = (typeof VARIANT_COLUMNS)[number];

/** `name_pt-BR` etc. (codes exactly as in URLs). */
export function translationColumn(column: ProductTranslationColumn, locale: LocaleCode): string {
  return `${column}_${locale}`;
}

/** Every products.csv column in export order. */
export function productCsvColumns(includeSeller: boolean): string[] {
  const base: string[] = PRODUCT_BASE_COLUMNS.filter((column) => includeSeller || column !== "seller_id");
  for (const locale of LOCALE_CODES) {
    for (const { column } of PRODUCT_TRANSLATION_FIELDS) base.push(translationColumn(column, locale));
  }
  return base;
}

/** Header comparison key: trimmed, lower-case, "-" → "_" (so `name_pt-BR` matches `name_pt_br`). */
export function canonicalHeader(header: string): string {
  return header.trim().toLowerCase().replace(/-/g, "_");
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

/** Errors (admin.productCsv.errors.<code>). File-level codes make the whole file unusable. */
export const CSV_ERROR_CODES = [
  // file level
  "fileTooLarge",
  "fileEmpty",
  "encoding",
  "xlsx",
  "binary",
  "tooManyRows",
  "unterminatedQuote",
  "unexpectedCharacter",
  "fieldTooLong",
  "duplicateColumn",
  "missingColumn",
  "looksLikeVariants",
  "looksLikeProducts",
  // row level, both files
  "tooManyCells",
  "foreignSku",
  "invalidPrice",
  // products
  "skuRequired",
  "invalidSku",
  "duplicateSku",
  "notLinked",
  "sellerRequired",
  "unknownSeller",
  "categoryRequired",
  "unknownCategory",
  "categoryNotLeaf",
  "unknownBrand",
  "invalidStatus",
  "basePriceRequired",
  "saleAboveBase",
  "invalidDeliveryDays",
  "invalidImageUrl",
  "duplicateImage",
  "tooManyImages",
  "invalidSpec",
  "unknownAttribute",
  "axisAttributeInSpecs",
  "unknownAttributeValue",
  "englishNameRequired",
  "translationNameRequired",
  "tooLong",
  "invalidSlug",
  "duplicateSlug",
  "slugTaken",
  // variants
  "variantSkuRequired",
  "invalidVariantSku",
  "duplicateVariantSku",
  "productSkuRequired",
  "invalidProductSku",
  "unknownProduct",
  "productRowInvalid",
  "variantProductMismatch",
  "unknownColor",
  "invalidOptionAttribute",
  "optionRequired",
  "optionAttributeRequired",
  "unknownOption",
  "invalidStock",
  "invalidStockExported",
  "stockChangedSinceExport",
  "duplicateCombination",
  "mixedColor",
  "mixedOption",
  "mixedOptionAttribute",
  "tooManyVariants",
  // products, decided after reading variants.csv
  "noValidVariants",
] as const;
export type CsvErrorCode = (typeof CSV_ERROR_CODES)[number];

/** Warnings and notes (admin.productCsv.warnings.<code>); they never block the import. */
export const CSV_WARNING_CODES = [
  "noDataRows",
  "unknownColumn",
  "sellerColumnIgnored",
  "categoryInactive",
  "statusDefaulted",
  "noImages",
  "defaultVariant",
  // a product whose sale price (cards, sorting, price filter) is not the price of any of its variants (what the cart charges)
  "salePriceNotVariantPrice",
] as const;
export type CsvWarningCode = (typeof CSV_WARNING_CODES)[number];

/** Values interpolated into a message (raw cell text, numbers, column names, row lists). */
export type CsvMessageValues = Record<string, string | number>;

export type CsvMessage =
  | { level: "error"; code: CsvErrorCode; values?: CsvMessageValues }
  | { level: "warning" | "info"; code: CsvWarningCode; values?: CsvMessageValues };

export type CsvRowAction = "create" | "update" | "unchanged" | "error";

export interface CsvRowReport {
  /** Spreadsheet row number (the header is row 1; blank rows count, a cell with line breaks is still one row). */
  row: number;
  /** Text line where the record starts (differs from `row` when earlier cells contain line breaks). */
  line: number;
  /** Product SKU (products file) or variant SKU (variants file) as normalised, or the raw cell. */
  sku: string;
  /** For variant rows: the product SKU. */
  productSku?: string;
  action: CsvRowAction;
  /** CSV columns whose values change (create: the columns that were filled). */
  changes: string[];
  messages: CsvMessage[];
}

export type CsvDelimiterChar = "," | ";" | "\t";

export interface CsvFileReport {
  kind: CsvFileKind;
  fileName: string;
  /** Detected separator (null when the file could not be read). */
  delimiter: CsvDelimiterChar | null;
  /** Non-blank data rows. */
  totalRows: number;
  counts: Record<CsvRowAction, number>;
  /** File-level messages (fatal errors, ignored columns …). */
  messages: CsvMessage[];
  /** The file could not be used at all (encoding, syntax, headers, size). */
  fatal: boolean;
  rows: CsvRowReport[];
}

export interface ProductImportReport {
  products: CsvFileReport | null;
  variants: CsvFileReport | null;
  /** Rows with errors (both files). */
  errorRows: number;
  /** Rows that would create or update something (both files). */
  changeRows: number;
  /** A file-level error: nothing can be imported until it is fixed. */
  fatal: boolean;
  /** Default variants that would be created for new products without rows in variants.csv. */
  defaultVariants: number;
}

/** What a commit wrote. */
export interface ProductImportSummary {
  productsCreated: number;
  productsUpdated: number;
  variantsCreated: number;
  variantsUpdated: number;
  defaultVariants: number;
  /** Rows skipped because of errors ("import valid rows only"). */
  skippedRows: number;
}

/** Fresh zero counts. */
export function emptyCounts(): Record<CsvRowAction, number> {
  return { create: 0, update: 0, unchanged: 0, error: 0 };
}

// ---------------------------------------------------------------------------
// Export URLs
// ---------------------------------------------------------------------------

export const PRODUCT_EXPORT_PATH = "/api/admin/products/export";

/** List filters the export understands (same names and formats as the products table URL). */
export const PRODUCT_EXPORT_FILTER_PARAMS = ["q", "category", "brand", "status", "seller"] as const;

export interface ProductExportHrefOptions {
  file: CsvFileKind;
  delimiter?: CsvExportDelimiter;
  /** Admin UI locale: category paths and name search use it (English fallback). */
  locale?: LocaleCode;
  /** Header plus at most 3 example rows. */
  template?: boolean;
  /** Current list filters, e.g. the products table's search params. */
  filters?: URLSearchParams | Record<string, string | string[] | undefined>;
}

/** `/api/admin/products/export?file=…` (not locale-prefixed: use a plain <a href download>). */
export function productExportHref(options: ProductExportHrefOptions): string {
  const params = new URLSearchParams();
  params.set("file", options.file);
  if (options.delimiter && options.delimiter !== "comma") params.set("delimiter", options.delimiter);
  if (options.locale) params.set("locale", options.locale);
  if (options.template) params.set("template", "1");
  const filters = options.filters;
  if (filters) {
    for (const key of PRODUCT_EXPORT_FILTER_PARAMS) {
      const raw = filters instanceof URLSearchParams ? filters.getAll(key) : filters[key];
      const values = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
      for (const value of values) if (value !== "") params.append(key, value);
    }
  }
  return `${PRODUCT_EXPORT_PATH}?${params.toString()}`;
}
