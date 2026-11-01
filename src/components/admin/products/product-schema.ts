/**
 * Product editor contract — ISOMORPHIC (no "use client", no server imports): the client
 * form (useAdminForm) and the server action (saveProduct) validate with the same schema,
 * compute prices with the same money rule and hash translations the same way.
 *
 *   productFormSchema          Zod schema of the editor values (messages are i18n keys)
 *   resolvePricing(...)        the money rule: { salePrice, discountPercent } from the inputs
 *   translationHash(values)    fingerprint of one locale's saved row (3-way merge on save)
 *   generatedVariantSku(...)   `${SKU}-${colorKey}-${valueKey}` like the seed
 *
 * Money rule: salePrice is always set; without a discount
 * salePrice = basePrice and discountPercent = null. When the admin enters a percent p,
 * salePrice = round2(basePrice × (1 − p/100)); when the admin enters a sale price,
 * discountPercent = round((1 − sale/base) × 100) (null when it rounds to 0, at most 99);
 * sale ≤ base.
 */
import { z } from "zod";
import {
  decimalField,
  encodeMessage,
  formError,
  idField,
  intField,
  optionalDecimalField,
  optionalIdField,
  percentField,
  SLUG_PATTERN,
} from "@/components/admin/form/schema";
import { DEFAULT_LOCALE, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { getEntityDef } from "@/lib/admin/translatable";

/** Product SKU: 3–40 capital Latin letters, digits and hyphens (upper-cased on input). */
export const PRODUCT_SKU_PATTERN = /^[A-Z0-9-]{3,40}$/;
/** Variant SKU: seeded ones use lower-case value keys ("DRESS-0001-brown-l"), so both cases are allowed. */
export const VARIANT_SKU_PATTERN = /^[A-Za-z0-9-]{3,64}$/;

export const MIN_PRICE = 0.01;
export const MAX_PRICE = 1_000_000;
export const MAX_STOCK = 100_000;
export const MIN_DELIVERY_DAYS = 1;
export const MAX_DELIVERY_DAYS = 60;
export const MAX_VARIANTS = 200;
export const MAX_SPECS = 40;
export const MAX_SPEC_VALUES = 20;
export const MAX_PRODUCT_IMAGES = 20;

/** Second variant axis: none, the clothing `size` attribute or the electronics `storage` attribute. */
export const SECOND_AXES = ["none", "size", "storage"] as const;
export type SecondAxis = (typeof SECOND_AXES)[number];
export type AxisAttributeKey = Exclude<SecondAxis, "none">;

/** Spec attributes that may hold several values on one product (the seed does it for connectivity). */
export const MULTI_VALUE_SPEC_KEYS: readonly string[] = ["connectivity"];

export const PRICE_MODES = ["sale", "percent"] as const;
export type PriceMode = (typeof PRICE_MODES)[number];

/** Translatable fields of a product, in registry order. */
export const PRODUCT_TRANSLATION_FIELDS = ["name", "slug", "shortDescription", "description", "metaTitle", "metaDescription"] as const;
export type ProductTranslationField = (typeof PRODUCT_TRANSLATION_FIELDS)[number];
export type ProductTranslationValues = Record<ProductTranslationField, string>;

/** Column limits from the translation registry (src/lib/admin/translatable.ts). */
const FIELD_LIMITS: Record<ProductTranslationField, number> = (() => {
  const limits = {} as Record<ProductTranslationField, number>;
  const def = getEntityDef("product");
  for (const name of PRODUCT_TRANSLATION_FIELDS) {
    limits[name] = def.fields.find((field) => field.name === name)?.maxLength ?? 191;
  }
  return limits;
})();

export const PRODUCT_FIELD_LIMITS: Readonly<Record<ProductTranslationField, number>> = FIELD_LIMITS;

/** Required fields of a product translation row (registry: name, slug). */
export const REQUIRED_TRANSLATION_FIELDS: readonly ProductTranslationField[] = getEntityDef("product")
  .fields.filter((field) => field.required)
  .map((field) => field.name as ProductTranslationField);

/** Error message keys of this editor (admin.products.errors.*), optionally with ICU values. */
export function productError(code: string, values?: Record<string, string | number>): string {
  return encodeMessage(`admin.products.errors.${code}`, values);
}

/* ------------------------------------------------------------------ */
/* Money rule                                                          */
/* ------------------------------------------------------------------ */

/** Rounds to cents without binary noise (1.005 → 1.01). */
export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export interface ResolvedPricing {
  basePrice: number;
  salePrice: number;
  discountPercent: number | null;
}

/**
 * The money rule. `mode` says which value the person typed; the other one is derived.
 * An empty sale price / percent means "no discount". Returns null when the inputs are
 * not usable numbers (the schema reports those).
 */
export function resolvePricing(
  basePrice: number | null | undefined,
  mode: PriceMode,
  salePrice: number | null | undefined,
  discountPercent: number | null | undefined,
): ResolvedPricing | null {
  if (typeof basePrice !== "number" || !Number.isFinite(basePrice) || basePrice <= 0) return null;
  const base = round2(basePrice);
  if (mode === "percent") {
    if (discountPercent === null || discountPercent === undefined) return { basePrice: base, salePrice: base, discountPercent: null };
    if (!Number.isFinite(discountPercent)) return null;
    const sale = round2(base * (1 - discountPercent / 100));
    return { basePrice: base, salePrice: sale, discountPercent: sale < base ? Math.round(discountPercent) : null };
  }
  if (salePrice === null || salePrice === undefined) return { basePrice: base, salePrice: base, discountPercent: null };
  if (!Number.isFinite(salePrice)) return null;
  const sale = round2(salePrice);
  if (sale >= base) return { basePrice: base, salePrice: sale, discountPercent: null };
  const percent = Math.min(99, Math.round((1 - sale / base) * 100));
  return { basePrice: base, salePrice: sale, discountPercent: percent > 0 ? percent : null };
}

/* ------------------------------------------------------------------ */
/* Translation values                                                  */
/* ------------------------------------------------------------------ */

/** Empty values of one locale. */
export function emptyTranslation(): ProductTranslationValues {
  return { name: "", slug: "", shortDescription: "", description: "", metaTitle: "", metaDescription: "" };
}

/** Trimmed values (line breaks normalised in the description, collapsed elsewhere). */
export function normalizeTranslation(values: Partial<Record<ProductTranslationField, string | null | undefined>>): ProductTranslationValues {
  const out = emptyTranslation();
  for (const field of PRODUCT_TRANSLATION_FIELDS) {
    const raw = values[field] ?? "";
    out[field] =
      field === "description" || field === "shortDescription"
        ? raw.replace(/\r\n?/g, "\n").trim()
        : raw.replace(/[\r\n\t]+/g, " ").trim();
  }
  return out;
}

export function isEmptyTranslation(values: ProductTranslationValues): boolean {
  return PRODUCT_TRANSLATION_FIELDS.every((field) => values[field] === "");
}

export function sameTranslation(a: ProductTranslationValues, b: ProductTranslationValues): boolean {
  return PRODUCT_TRANSLATION_FIELDS.every((field) => a[field] === b[field]);
}

/** cyrb53: a fast 53-bit string hash, identical in Node and the browser. */
function cyrb53(text: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Fingerprint of a JSON-serialisable value (versions of variants / specs). */
export function fingerprint(value: unknown): string {
  return cyrb53(JSON.stringify(value));
}

/**
 * Fingerprint of one locale's translation row (null = no row). The editor keeps the
 * fingerprint of what it last saw in the database; the save action compares it with the
 * current row to detect edits made elsewhere meanwhile (Translations page, CSV import).
 */
export function translationHash(values: Partial<Record<ProductTranslationField, string | null | undefined>> | null): string | null {
  if (!values) return null;
  const normalized = normalizeTranslation(values);
  return fingerprint(PRODUCT_TRANSLATION_FIELDS.map((field) => normalized[field]));
}

/* ------------------------------------------------------------------ */
/* Variant helpers                                                     */
/* ------------------------------------------------------------------ */

/** SKU of a generated variant, the seed's pattern: "DRESS-0001-brown-l", "PHONE-0042-black-256gb". */
export function generatedVariantSku(productSku: string, colorKey: string | null, valueKey: string | null): string {
  const base = productSku.trim().toUpperCase() || "SKU";
  const parts = [base, colorKey, valueKey].filter((part): part is string => Boolean(part));
  const sku = parts.length === 1 ? `${base}-1` : parts.join("-");
  return sku.replace(/[^A-Za-z0-9-]+/g, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "").slice(0, 64);
}

/** "color:option" key of a variant combination (null parts as "-"). */
export function combinationKey(colorValueId: number | null | undefined, optionValueId: number | null | undefined): string {
  return `${colorValueId ?? "-"}:${optionValueId ?? "-"}`;
}

/* ------------------------------------------------------------------ */
/* Schema                                                              */
/* ------------------------------------------------------------------ */

const required = formError("required");

function textValue(max: number, multiline: boolean) {
  return z
    .string({ error: formError("invalid") })
    .transform((value) => (multiline ? value.replace(/\r\n?/g, "\n").trim() : value.replace(/[\r\n\t]+/g, " ").trim()))
    .pipe(z.string().max(max, formError("tooLong", { max })));
}

const translationValuesSchema = z.object({
  name: textValue(FIELD_LIMITS.name, false),
  slug: textValue(FIELD_LIMITS.slug, false).refine((value) => value === "" || SLUG_PATTERN.test(value), formError("slug")),
  shortDescription: textValue(FIELD_LIMITS.shortDescription, true),
  description: textValue(FIELD_LIMITS.description, true),
  metaTitle: textValue(FIELD_LIMITS.metaTitle, false),
  metaDescription: textValue(FIELD_LIMITS.metaDescription, false),
});

/**
 * Save rule for one locale: all fields empty → no row (English is required);
 * partially filled → the required fields (name, slug) must be set.
 */
const translationsSchema = z.record(z.enum(LOCALE_CODES), translationValuesSchema).superRefine((value, ctx) => {
  for (const locale of LOCALE_CODES) {
    const row = value[locale];
    if (!row) continue;
    const filled = PRODUCT_TRANSLATION_FIELDS.some((field) => row[field] !== "");
    if (!filled && locale !== DEFAULT_LOCALE) continue;
    for (const field of REQUIRED_TRANSLATION_FIELDS) {
      if (row[field] === "") ctx.addIssue({ code: "custom", path: [locale, field], message: required });
    }
  }
});

const variantSchema = z.object({
  /** Existing ProductVariant id, null for a new row. */
  id: z.number().int().positive().nullable(),
  /** Client-side row key (React list key). */
  key: z.string().max(64),
  sku: z
    .string({ error: formError("invalid") })
    .trim()
    .min(1, required)
    .regex(VARIANT_SKU_PATTERN, productError("variantSku")),
  colorValueId: z.number().int().positive().nullable(),
  optionValueId: z.number().int().positive().nullable(),
  price: decimalField({ min: MIN_PRICE, max: MAX_PRICE, decimals: 2 }),
  stock: intField({ min: 0, max: MAX_STOCK }),
  /** Stock when the editor loaded the row; the server writes stock only when it differs (orders change stock meanwhile). */
  originalStock: z.number().int().nullable(),
});

const specSchema = z.object({
  key: z.string().max(64),
  attributeId: idField(),
  valueIds: z.array(z.number().int().positive()).min(1, required).max(MAX_SPEC_VALUES, formError("tooMany", { max: MAX_SPEC_VALUES })),
});

export const productFormSchema = z
  .object({
    categoryId: idField(),
    brandId: optionalIdField(),
    /** Admin only; sellers are always saved with their own seller. */
    sellerId: optionalIdField(),
    sku: z
      .string({ error: formError("invalid") })
      .trim()
      .toUpperCase()
      .min(1, required)
      .regex(PRODUCT_SKU_PATTERN, productError("sku")),
    isActive: z.boolean(),
    deliveryDays: intField({ min: MIN_DELIVERY_DAYS, max: MAX_DELIVERY_DAYS }),
    basePrice: decimalField({ min: MIN_PRICE, max: MAX_PRICE, decimals: 2 }),
    priceMode: z.enum(PRICE_MODES),
    salePrice: optionalDecimalField({ min: MIN_PRICE, max: MAX_PRICE, decimals: 2 }),
    discountPercent: percentField({ min: 1, max: 99 }),
    secondAxis: z.enum(SECOND_AXES),
    variants: z
      .array(variantSchema)
      .min(1, productError("noVariants"))
      .max(MAX_VARIANTS, formError("tooMany", { max: MAX_VARIANTS })),
    specs: z.array(specSchema).max(MAX_SPECS, formError("tooMany", { max: MAX_SPECS })),
    translations: translationsSchema,
  })
  .superRefine((value, ctx) => {
    // Money rule: the sale price may not exceed the list price and must stay above zero.
    if (value.priceMode === "sale" && value.salePrice !== null && value.salePrice > value.basePrice) {
      ctx.addIssue({ code: "custom", path: ["salePrice"], message: productError("saleAboveBase") });
    }
    const pricing = resolvePricing(value.basePrice, value.priceMode, value.salePrice, value.discountPercent);
    if (pricing && pricing.salePrice < MIN_PRICE) {
      ctx.addIssue({ code: "custom", path: [value.priceMode === "percent" ? "discountPercent" : "salePrice"], message: productError("salePositive") });
    }

    // Variants: one axis at a time, all-or-none colours / option values, unique combinations and SKUs.
    const variants = value.variants;
    const anyColor = variants.some((variant) => variant.colorValueId !== null);
    const combos = new Map<string, number>();
    const skus = new Map<string, number>();
    variants.forEach((variant, index) => {
      if (anyColor && variant.colorValueId === null) {
        ctx.addIssue({ code: "custom", path: ["variants", index, "colorValueId"], message: productError("colorMixed") });
      }
      if (value.secondAxis === "none" && variant.optionValueId !== null) {
        ctx.addIssue({ code: "custom", path: ["variants", index, "optionValueId"], message: formError("invalid") });
      }
      if (value.secondAxis !== "none" && variant.optionValueId === null) {
        ctx.addIssue({ code: "custom", path: ["variants", index, "optionValueId"], message: productError("optionRequired") });
      }
      const combo = combinationKey(variant.colorValueId, variant.optionValueId);
      if (combos.has(combo)) {
        ctx.addIssue({ code: "custom", path: ["variants", index, value.secondAxis === "none" ? "colorValueId" : "optionValueId"], message: productError("duplicateVariant") });
      } else combos.set(combo, index);
      const sku = variant.sku.trim().toLowerCase();
      if (sku) {
        if (skus.has(sku)) ctx.addIssue({ code: "custom", path: ["variants", index, "sku"], message: productError("variantSkuDuplicate") });
        else skus.set(sku, index);
      }
    });

    // Specs: one row per attribute, no repeated values.
    const attributes = new Set<number>();
    value.specs.forEach((spec, index) => {
      if (attributes.has(spec.attributeId)) ctx.addIssue({ code: "custom", path: ["specs", index, "attributeId"], message: productError("duplicateSpec") });
      attributes.add(spec.attributeId);
      if (new Set(spec.valueIds).size !== spec.valueIds.length) ctx.addIssue({ code: "custom", path: ["specs", index, "valueIds"], message: formError("invalid") });
    });
  });

export type ProductFormInput = z.input<typeof productFormSchema>;
export type ProductFormValues = z.output<typeof productFormSchema>;
export type ProductVariantInput = ProductFormInput["variants"][number];
export type ProductSpecInput = ProductFormInput["specs"][number];

/** Concurrency tokens the editor loaded with (see saveProduct). */
export const productConcurrencySchema = z.object({
  /** Product.updatedAt as ISO (required for edits). */
  updatedAt: z.string().max(40).nullable(),
  /** Fingerprints computed by the server when the editor loaded. */
  variantsVersion: z.string().max(40).nullable(),
  specsVersion: z.string().max(40).nullable(),
  /** translationHash of each locale's row as the editor last saw it (null = no row). */
  baseline: z.record(z.enum(LOCALE_CODES), z.string().max(40).nullable()),
});
export type ProductConcurrency = z.infer<typeof productConcurrencySchema>;

export const saveProductInputSchema = z.object({
  /** null = create. */
  id: z.number().int().positive().max(2_147_483_647).nullable(),
  /** Admin UI locale (names in the returned editor data). */
  locale: z.enum(LOCALE_CODES),
  values: productFormSchema,
  concurrency: productConcurrencySchema,
});

/** Empty translations for every locale. */
export function emptyTranslations(): Record<LocaleCode, ProductTranslationValues> {
  const out = {} as Record<LocaleCode, ProductTranslationValues>;
  for (const locale of LOCALE_CODES) out[locale] = emptyTranslation();
  return out;
}
