/**
 * Registry of translatable entities (CLIENT-SAFE: plain data, no Prisma imports).
 *
 * Every shopper-facing text lives in a *Translation table keyed by locale. This
 * registry describes each of them once, so the Translations page,
 * the per-entity editors (TranslationTabs) and src/lib/admin/translations.ts (the
 * server side that reads and writes the rows) agree on:
 *   - which Prisma model / foreign key holds the rows,
 *   - which fields are translatable, their kind, limit and whether they are required,
 *   - how "Translate from English" fills each field (machine translation, verbatim copy,
 *     or a slug derived from another field),
 *   - who may touch the entity (seller-scoped or admin-only) and where it is edited.
 *
 * Status of one locale (see translationStatusOf):
 *   "missing"     no row, or a required field is empty
 *   "needsReview" complete row with needsReview = true (machine-translated / not checked yet)
 *   "translated"  complete row with needsReview = false
 * English is the source and is never machine-translated; its status uses the same rules.
 *
 * Product image alt text is optional: an image is part of the translation workload only
 * when it has English alt text (`conditional: "sourceRequired"`). Images without English
 * alt text fall back to the translated product name on the storefront and are left out
 * of issue lists and completion numbers.
 *
 * Admin edit links (locale-less; render with Link from @/i18n/navigation):
 *   product        /admin/products/{id}
 *   productImage   /admin/products/{productId}#images
 *   category       /admin/categories?edit={id}
 *   brand          /admin/brands?edit={id}
 *   seller         — (no seller editor in the admin; edited on the Translations page only)
 *   attribute      /admin/attributes?edit={id}
 *   attributeValue /admin/attributes?edit={attributeId}
 *   banner         /admin/banners?edit={id}
 *   pickupPoint    /admin/pickup-points?edit={id}
 *   store          /admin/settings#store-name (the StoreProfile singleton: store name per locale)
 */
import { DEFAULT_LOCALE, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { SLUG_MAX_LENGTH } from "@/lib/slugify";

export const TRANSLATABLE_TYPES = [
  "product",
  "productImage",
  "category",
  "brand",
  "seller",
  "attribute",
  "attributeValue",
  "banner",
  "pickupPoint",
  "store",
] as const;

export type TranslatableType = (typeof TRANSLATABLE_TYPES)[number];

export function isTranslatableType(value: unknown): value is TranslatableType {
  return typeof value === "string" && (TRANSLATABLE_TYPES as readonly string[]).includes(value);
}

export const TRANSLATION_STATUSES = ["translated", "needsReview", "missing"] as const;
export type TranslationStatus = (typeof TRANSLATION_STATUSES)[number];

/**
 * - text      single-line text (names, titles, addresses)
 * - longText  multi-line text (descriptions; product descriptions use the RichText Markdown subset)
 * - slug      URL slug, unique per locale (products, categories)
 * - meta      SEO title / description
 * - image     per-locale image URL (banners); never machine-translated
 */
export type TranslationFieldKind = "text" | "longText" | "slug" | "meta" | "image";

/** How "Translate from English" fills a field. */
export type TranslationFill = "translate" | "copy" | "slug";

export interface TranslationFieldDef {
  /** Column name in the *Translation table (also the key in value records). */
  readonly name: string;
  readonly kind: TranslationFieldKind;
  /** Required for the locale to count as translated (and for a row to be created). */
  readonly required: boolean;
  /** Maximum length in characters (database column limit). */
  readonly maxLength: number;
  readonly fill: TranslationFill;
  /** For `fill: "slug"`: the field the slug is generated from. */
  readonly from?: string;
  /** i18n key of the field label (admin.translations.fields.*). */
  readonly labelKey: string;
}

export type TranslationScope = "seller" | "admin";

export interface TranslatableEntityDef {
  readonly type: TranslatableType;
  /** Prisma delegate of the translation table (prisma[model]). */
  readonly model:
    | "productTranslation"
    | "productImageTranslation"
    | "categoryTranslation"
    | "brandTranslation"
    | "sellerTranslation"
    | "attributeTranslation"
    | "attributeValueTranslation"
    | "bannerTranslation"
    | "pickupPointTranslation"
    | "storeProfileTranslation";
  /** Foreign key column of the translation table pointing at the entity. */
  readonly foreignKey: "productId" | "imageId" | "categoryId" | "brandId" | "sellerId" | "attributeId" | "valueId" | "bannerId" | "pickupPointId" | "storeProfileId";
  readonly fields: readonly TranslationFieldDef[];
  /** Field whose English value names the entity in lists (productImage: alt text; the list also shows the product). */
  readonly labelField: string;
  /** "seller": sellers may translate rows of their own products; "admin": ADMIN only. */
  readonly scope: TranslationScope;
  /** Uniqueness domain of the slug field, if any (see ensureUniqueSlug). */
  readonly slugKind?: "product" | "category";
  /** "sourceRequired": only entities with a complete English row are part of the workload. */
  readonly conditional?: "sourceRequired";
  /** i18n key of the entity type label (admin.entities.*). */
  readonly labelKey: string;
}

const field = (
  name: string,
  kind: TranslationFieldKind,
  options: { required?: boolean; maxLength: number; fill?: TranslationFill; from?: string },
): TranslationFieldDef => ({
  name,
  kind,
  required: options.required ?? false,
  maxLength: options.maxLength,
  fill: options.fill ?? (kind === "slug" ? "slug" : kind === "image" ? "copy" : "translate"),
  from: options.from,
  labelKey: `admin.translations.fields.${name}`,
});

/** Column limits (Prisma String = VARCHAR(191); @db.Text holds ~16k 4-byte characters). */
const VARCHAR = 191;
const TEXT = 16_000;

export const TRANSLATABLE_ENTITIES: Readonly<Record<TranslatableType, TranslatableEntityDef>> = {
  product: {
    type: "product",
    model: "productTranslation",
    foreignKey: "productId",
    labelField: "name",
    scope: "seller",
    slugKind: "product",
    labelKey: "admin.entities.product",
    fields: [
      field("name", "text", { required: true, maxLength: VARCHAR }),
      field("slug", "slug", { required: true, maxLength: SLUG_MAX_LENGTH, from: "name" }),
      field("shortDescription", "longText", { maxLength: 500 }),
      field("description", "longText", { maxLength: TEXT }),
      field("metaTitle", "meta", { maxLength: VARCHAR }),
      field("metaDescription", "meta", { maxLength: 500 }),
    ],
  },
  productImage: {
    type: "productImage",
    model: "productImageTranslation",
    foreignKey: "imageId",
    labelField: "altText",
    scope: "seller",
    conditional: "sourceRequired",
    labelKey: "admin.entities.productImage",
    fields: [field("altText", "text", { required: true, maxLength: 300 })],
  },
  category: {
    type: "category",
    model: "categoryTranslation",
    foreignKey: "categoryId",
    labelField: "name",
    scope: "admin",
    slugKind: "category",
    labelKey: "admin.entities.category",
    fields: [
      field("name", "text", { required: true, maxLength: VARCHAR }),
      field("slug", "slug", { required: true, maxLength: SLUG_MAX_LENGTH, from: "name" }),
      field("metaTitle", "meta", { maxLength: VARCHAR }),
      field("metaDescription", "meta", { maxLength: 500 }),
    ],
  },
  brand: {
    type: "brand",
    model: "brandTranslation",
    foreignKey: "brandId",
    labelField: "name",
    scope: "admin",
    labelKey: "admin.entities.brand",
    fields: [
      // Brand names are proper nouns: copied verbatim, then reviewed like any other row.
      field("name", "text", { required: true, maxLength: VARCHAR, fill: "copy" }),
      field("description", "longText", { maxLength: TEXT }),
    ],
  },
  seller: {
    type: "seller",
    model: "sellerTranslation",
    foreignKey: "sellerId",
    labelField: "name",
    scope: "admin",
    labelKey: "admin.entities.seller",
    fields: [
      // Shop names are proper nouns too (a translator may still localise them by hand).
      field("name", "text", { required: true, maxLength: VARCHAR, fill: "copy" }),
      field("about", "longText", { maxLength: TEXT }),
    ],
  },
  attribute: {
    type: "attribute",
    model: "attributeTranslation",
    foreignKey: "attributeId",
    labelField: "name",
    scope: "admin",
    labelKey: "admin.entities.attribute",
    fields: [field("name", "text", { required: true, maxLength: VARCHAR })],
  },
  attributeValue: {
    type: "attributeValue",
    model: "attributeValueTranslation",
    foreignKey: "valueId",
    labelField: "value",
    scope: "admin",
    labelKey: "admin.entities.attributeValue",
    fields: [field("value", "text", { required: true, maxLength: VARCHAR })],
  },
  banner: {
    type: "banner",
    model: "bannerTranslation",
    foreignKey: "bannerId",
    labelField: "title",
    scope: "admin",
    labelKey: "admin.entities.banner",
    fields: [
      field("title", "text", { required: true, maxLength: VARCHAR }),
      field("subtitle", "text", { maxLength: VARCHAR }),
      // Banner artwork may contain baked-in text, so each locale has its own image;
      // "Translate from English" copies the English image as a starting point.
      field("imageUrl", "image", { required: true, maxLength: 500 }),
    ],
  },
  pickupPoint: {
    type: "pickupPoint",
    model: "pickupPointTranslation",
    foreignKey: "pickupPointId",
    labelField: "name",
    scope: "admin",
    labelKey: "admin.entities.pickupPoint",
    fields: [
      field("name", "text", { required: true, maxLength: VARCHAR }),
      field("address", "text", { required: true, maxLength: VARCHAR }),
      field("hours", "text", { required: true, maxLength: VARCHAR }),
    ],
  },
  store: {
    type: "store",
    model: "storeProfileTranslation",
    foreignKey: "storeProfileId",
    labelField: "storeName",
    scope: "admin",
    labelKey: "admin.entities.store",
    // Shown in the header, footer, page titles, emails and invoices of each language (admin Settings).
    fields: [field("storeName", "text", { required: true, maxLength: 100 })],
  },
};

/** The registry entry of `type`. */
export function getEntityDef(type: TranslatableType): TranslatableEntityDef {
  return TRANSLATABLE_ENTITIES[type];
}

/** Field names of `type` in registry order. */
export function fieldNames(type: TranslatableType): string[] {
  return TRANSLATABLE_ENTITIES[type].fields.map((f) => f.name);
}

/** Required field names of `type`. */
export function requiredFieldNames(type: TranslatableType): string[] {
  return TRANSLATABLE_ENTITIES[type].fields.filter((f) => f.required).map((f) => f.name);
}

/** English: the source of every machine translation. */
export const SOURCE_LOCALE: LocaleCode = DEFAULT_LOCALE;

/** Locales that can be machine-translated (every locale except the source), in switcher order. */
export const TARGET_LOCALES: readonly LocaleCode[] = LOCALE_CODES.filter((code) => code !== SOURCE_LOCALE);

/** Values of one translation row by field name (null / "" = empty). */
export type TranslationValues = Record<string, string | null>;

/** The stored shape the status rule needs. */
export interface TranslationRowState {
  needsReview: boolean;
  values: TranslationValues;
}

const isFilled = (value: string | null | undefined): boolean => typeof value === "string" && value.trim() !== "";

/** Status of one locale from its row (undefined = no row). See the file header. */
export function translationStatusOf(type: TranslatableType, row: TranslationRowState | undefined): TranslationStatus {
  if (!row) return "missing";
  const complete = TRANSLATABLE_ENTITIES[type].fields.every((f) => !f.required || isFilled(row.values[f.name]));
  if (!complete) return "missing";
  return row.needsReview ? "needsReview" : "translated";
}

/** Locale → status for every locale (missing where `rows` has no entry). */
export function statusesOf(
  type: TranslatableType,
  rows: Partial<Record<LocaleCode, TranslationRowState>>,
): Record<LocaleCode, TranslationStatus> {
  const result = {} as Record<LocaleCode, TranslationStatus>;
  for (const locale of LOCALE_CODES) result[locale] = translationStatusOf(type, rows[locale]);
  return result;
}

/** A reference to one entity; the list row id format is `${type}:${id}`. */
export interface TranslatableRef {
  type: TranslatableType;
  id: number;
}

export function formatEntityKey(ref: TranslatableRef): string {
  return `${ref.type}:${ref.id}`;
}

export function parseEntityKey(key: string): TranslatableRef | null {
  const [type, rawId, extra] = key.split(":");
  const id = Number(rawId);
  if (extra !== undefined || !isTranslatableType(type) || !Number.isSafeInteger(id) || id <= 0) return null;
  return { type, id };
}

/**
 * Admin page where the entity itself is edited (locale-less href for Link from
 * @/i18n/navigation), or null when there is none (sellers). `parentId` is the product
 * of a productImage and the attribute of an attributeValue.
 */
export function entityEditHref(type: TranslatableType, id: number, parentId?: number | null): string | null {
  switch (type) {
    case "product":
      return `/admin/products/${id}`;
    case "productImage":
      return parentId ? `/admin/products/${parentId}#images` : null;
    case "category":
      return `/admin/categories?edit=${id}`;
    case "brand":
      return `/admin/brands?edit=${id}`;
    case "seller":
      return null;
    case "attribute":
      return `/admin/attributes?edit=${id}`;
    case "attributeValue":
      return parentId ? `/admin/attributes?edit=${parentId}` : null;
    case "banner":
      return `/admin/banners?edit=${id}`;
    case "pickupPoint":
      return `/admin/pickup-points?edit=${id}`;
    case "store":
      return "/admin/settings#store-name";
  }
}

/** Entity types a role may see on the Translations page. */
export function translatableTypesFor(role: "ADMIN" | "SELLER"): TranslatableType[] {
  return TRANSLATABLE_TYPES.filter((type) => role === "ADMIN" || TRANSLATABLE_ENTITIES[type].scope === "seller");
}
