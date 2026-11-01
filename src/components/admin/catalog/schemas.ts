/**
 * Form schemas of the catalog editors (ISOMORPHIC: used by the client forms through
 * useAdminForm AND re-parsed by the server actions in src/actions/admin/catalog.ts).
 *
 * Translatable fields live under `translations.<locale>.<field>` (every locale of
 * LOCALE_CODES is present; "" = empty). The translation rule, checked here and again
 * by the save transaction:
 *   - every field of a locale empty → no row (an existing non-English row is deleted);
 *   - English is required;
 *   - a locale with any value needs every required field (registry: TRANSLATABLE_ENTITIES);
 *   - slugs (categories) must match SLUG_PATTERN when given; an empty slug is generated
 *     from that locale's name on save.
 * Messages are admin.form.errors.* keys (formError) or admin.<area>.errors.* keys.
 */
import { z } from "zod";
import { formError, hexColorField, intField, optionalIdField, requiredText, slugField, SLUG_PATTERN } from "@/components/admin/form/schema";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import { getEntityDef, SOURCE_LOCALE, type TranslatableType } from "@/lib/admin/translatable";

/** Translatable entity types edited by the catalog pages. */
export type CatalogTranslatableType = Extract<TranslatableType, "category" | "brand" | "attribute" | "attributeValue">;

/** The translatable fields of each catalog type (registry order). */
export interface CatalogTranslationFields {
  category: { name: string; slug: string; metaTitle: string; metaDescription: string };
  brand: { name: string; description: string };
  attribute: { name: string };
  attributeValue: { value: string };
}

export type TranslationsOf<T extends CatalogTranslatableType> = Record<LocaleCode, CatalogTranslationFields[T]>;

function maxOf(type: CatalogTranslatableType, field: string): number {
  return getEntityDef(type).fields.find((entry) => entry.name === field)?.maxLength ?? 191;
}

/** Trimmed text with the registry's column limit ("" allowed; requiredness is checked per locale). */
function text(type: CatalogTranslatableType, field: string) {
  const max = maxOf(type, field);
  return z
    .string({ error: formError("invalid") })
    .trim()
    .max(max, formError("tooLong", { max }));
}

/** Per-locale required / slug checks (see the file header). Paths are relative to `translations`. */
function refineTranslations(type: CatalogTranslatableType) {
  const fields = getEntityDef(type).fields;
  return (translations: Record<LocaleCode, Record<string, string>>, ctx: z.RefinementCtx) => {
    for (const locale of LOCALE_CODES) {
      const row = translations[locale];
      const filled = fields.some((field) => (row[field.name] ?? "").trim() !== "");
      if (!filled && locale !== SOURCE_LOCALE) continue;
      for (const field of fields) {
        const value = (row[field.name] ?? "").trim();
        if (field.kind === "slug") {
          if (value !== "" && !SLUG_PATTERN.test(value)) ctx.addIssue({ code: "custom", path: [locale, field.name], message: formError("slug") });
          continue;
        }
        if (field.required && value === "") ctx.addIssue({ code: "custom", path: [locale, field.name], message: formError("required") });
      }
    }
  };
}

function translationsSchema<S extends z.ZodType>(type: CatalogTranslatableType, locale: S) {
  const refine = refineTranslations(type);
  return z.record(z.enum(LOCALE_CODES), locale).superRefine((value, ctx) => refine(value as Record<LocaleCode, Record<string, string>>, ctx));
}

const categoryLocale = z.object({
  name: text("category", "name"),
  slug: text("category", "slug"),
  metaTitle: text("category", "metaTitle"),
  metaDescription: text("category", "metaDescription"),
});
const brandLocale = z.object({ name: text("brand", "name"), description: text("brand", "description") });
const attributeLocale = z.object({ name: text("attribute", "name") });
const attributeValueLocale = z.object({ value: text("attributeValue", "value") });

/** Stable machine key (attribute / attribute value): lower-case letters, digits, single hyphens. */
export const MACHINE_KEY_MAX = 64;
export function machineKeyField() {
  return requiredText({ max: MACHINE_KEY_MAX }).regex(SLUG_PATTERN, formError("slug"));
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export const categoryFormSchema = z.object({
  parentId: optionalIdField(),
  /** One of CATEGORY_ICON_KEYS (or the category's current key); checked on the server. */
  iconKey: z
    .string({ error: formError("option") })
    .trim()
    .max(40, formError("option"))
    .nullable()
    .optional()
    .transform((value) => (value ? value : null)),
  isActive: z.boolean({ error: formError("invalid") }),
  translations: translationsSchema("category", categoryLocale),
});
export type CategoryFormValues = z.input<typeof categoryFormSchema>;
export type CategoryFormOutput = z.output<typeof categoryFormSchema>;

// ---------------------------------------------------------------------------
// Brands
// ---------------------------------------------------------------------------

export const BRAND_SLUG_MAX = 100;

export const brandFormSchema = z.object({
  /** Global, unique; used in /brand/{slug} and filter URLs. */
  slug: slugField({ max: BRAND_SLUG_MAX }),
  translations: translationsSchema("brand", brandLocale),
});
export type BrandFormValues = z.input<typeof brandFormSchema>;
export type BrandFormOutput = z.output<typeof brandFormSchema>;

// ---------------------------------------------------------------------------
// Attributes and values
// ---------------------------------------------------------------------------

export const ATTRIBUTE_TYPES = ["select", "color", "size", "text"] as const;
export type AttributeTypeValue = (typeof ATTRIBUTE_TYPES)[number];

/**
 * Attributes the storefront and the variant model depend on by key (color, size,
 * storage, ram are the filters; color/size/storage are the variant axes). Their key
 * and type are fixed and they cannot be deleted.
 */
export const SYSTEM_ATTRIBUTE_KEYS = ["color", "size", "storage", "ram"] as const;

export function isSystemAttributeKey(key: string): boolean {
  return (SYSTEM_ATTRIBUTE_KEYS as readonly string[]).includes(key);
}

export const SORT_ORDER_MAX = 100_000;

export const attributeFormSchema = z.object({
  /** Create only; ignored on update. */
  key: machineKeyField(),
  type: z.enum(ATTRIBUTE_TYPES, { error: formError("option") }),
  filterable: z.boolean({ error: formError("invalid") }),
  sortOrder: intField({ min: 0, max: SORT_ORDER_MAX }),
  translations: translationsSchema("attribute", attributeLocale),
});
export type AttributeFormValues = z.input<typeof attributeFormSchema>;
export type AttributeFormOutput = z.output<typeof attributeFormSchema>;

const attributeValueBase = z.object({
  /** Create only; ignored on update. */
  key: machineKeyField(),
  /** "#RRGGBB" for values of colour attributes, otherwise null. */
  colorHex: z
    .string({ error: formError("hexColor") })
    .trim()
    .max(7, formError("hexColor"))
    .nullable()
    .optional()
    .transform((value) => (value ? value.toUpperCase() : null)),
  translations: translationsSchema("attributeValue", attributeValueLocale),
});

/** Values of a colour attribute need a valid #RRGGBB swatch. */
const colorValueSchema = attributeValueBase.superRefine((value, ctx) => {
  const parsed = hexColorField().safeParse(value.colorHex ?? "");
  if (!parsed.success) ctx.addIssue({ code: "custom", path: ["colorHex"], message: value.colorHex ? formError("hexColor") : formError("required") });
});

export function attributeValueFormSchema(isColor: boolean) {
  return isColor ? colorValueSchema : attributeValueBase;
}
export type AttributeValueFormValues = z.input<typeof attributeValueBase>;
export type AttributeValueFormOutput = z.output<typeof attributeValueBase>;

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Every locale with every field of `type` set to "" (new entities). */
export function emptyTranslations<T extends CatalogTranslatableType>(type: T): TranslationsOf<T> {
  const fields = getEntityDef(type).fields.map((field) => field.name);
  const out = {} as Record<LocaleCode, Record<string, string>>;
  for (const locale of LOCALE_CODES) out[locale] = Object.fromEntries(fields.map((name) => [name, ""]));
  return out as TranslationsOf<T>;
}

/** Saved translation state of one locale as the editors receive it. */
export interface LocaleTranslationState<V> {
  exists: boolean;
  needsReview: boolean;
  /** Every field of the type ("" when empty or when there is no row). */
  values: V;
}

export type TranslationStatesOf<T extends CatalogTranslatableType> = Record<LocaleCode, LocaleTranslationState<CatalogTranslationFields[T]>>;

/** Form values (`translations`) from saved states. */
export function translationValuesOf<T extends CatalogTranslatableType>(states: TranslationStatesOf<T>): TranslationsOf<T> {
  const out = {} as Record<LocaleCode, CatalogTranslationFields[T]>;
  for (const locale of LOCALE_CODES) out[locale] = { ...states[locale].values };
  return out;
}
