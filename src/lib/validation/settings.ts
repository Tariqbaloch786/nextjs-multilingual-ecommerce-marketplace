/**
 * Store settings: keys, defaults and validation (client-safe — the admin
 * Settings form imports the schema; the server reads and writes through
 * src/lib/settings.ts).
 *
 * Each setting is one `Setting` row: `key` = the field name, `value` = the
 * JSON-encoded value. Money is in DEFAULT_CURRENCY with at most 2 decimals.
 * Error messages are encoded i18n keys under `admin.form.errors`
 * ("key|{json values}", see src/components/admin/form/schema.ts), rendered by
 * the form kit's <FieldError>.
 */
import { z } from "zod";
import { encodeMessage, formError, hasAtMostDecimals, intField, moneyField } from "@/components/admin/form/schema";
import { DEFAULT_CURRENCY, DEFAULT_LOCALE, DELIVERY_FEE, FREE_DELIVERY_THRESHOLD, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { currencyFractionDigits, isSupportedCurrencyCode, type CurrencySymbolPosition } from "@/lib/money";

/** Cache tag of the settings (`revalidateTag(SETTINGS_CACHE_TAG)` after a change). */
export const SETTINGS_CACHE_TAG = "settings";

/**
 * Lifetime of the cached settings, store names and currencies besides their tags: the tag
 * revalidation of an admin save is kept in memory only, so writes made outside the admin
 * (seed, scripts) or lost by a restart still show within this time.
 */
export const CACHE_BACKSTOP_SECONDS = 300;

export interface StoreSettings {
  /** Delivery fee charged when the order does not qualify for free delivery. */
  deliveryFee: number;
  /** Goods total (after the promo discount) from which delivery is free; 0 = always free. */
  freeDeliveryThreshold: number;
  /** A variant with stock at or below this is "low stock" in the admin (0 disables the warning). */
  lowStockThreshold: number;
  /** Email the customer when staff change an order's status. */
  statusEmails: boolean;
}

export type StoreSettingKey = keyof StoreSettings;

/** Defaults = the pre-admin constants in src/config/site.ts, so nothing changes until an admin edits them. */
export const DEFAULT_STORE_SETTINGS: Readonly<StoreSettings> = Object.freeze({
  deliveryFee: DELIVERY_FEE,
  freeDeliveryThreshold: FREE_DELIVERY_THRESHOLD,
  lowStockThreshold: 5,
  statusEmails: true,
});

export const STORE_SETTING_KEYS = ["deliveryFee", "freeDeliveryThreshold", "lowStockThreshold", "statusEmails"] as const satisfies readonly StoreSettingKey[];

export const MAX_DELIVERY_FEE = 1_000;
export const MAX_FREE_DELIVERY_THRESHOLD = 100_000;
export const MAX_LOW_STOCK_THRESHOLD = 10_000;

/** Money in cents precision; floating-point noise (0.1 + 0.2) is rounded away after validation. */
const money = (max: number) => moneyField({ min: 0, max }).transform((value) => Math.round(value * 100) / 100);

/**
 * Field schemas, built with the admin form kit (src/components/admin/form/schema.ts), so
 * messages are encoded `admin.form.errors.*` keys with their ICU values
 * (e.g. `admin.form.errors.min|{"min":0}`), rendered by <FieldError>.
 */
export const storeSettingsShape = {
  deliveryFee: money(MAX_DELIVERY_FEE),
  freeDeliveryThreshold: money(MAX_FREE_DELIVERY_THRESHOLD),
  lowStockThreshold: intField({ min: 0, max: MAX_LOW_STOCK_THRESHOLD }),
  statusEmails: z.boolean({ error: formError("invalid") }),
};

/** All settings (the Settings form). */
export const storeSettingsSchema = z.object(storeSettingsShape);

/** A partial update; unknown keys and non-objects are rejected (`admin.form.errors.invalid` on the root). */
export const storeSettingsPatchSchema = z.strictObject(
  {
    deliveryFee: storeSettingsShape.deliveryFee.optional(),
    freeDeliveryThreshold: storeSettingsShape.freeDeliveryThreshold.optional(),
    lowStockThreshold: storeSettingsShape.lowStockThreshold.optional(),
    statusEmails: storeSettingsShape.statusEmails.optional(),
  },
  { error: formError("invalid") },
);

export type StoreSettingsPatch = Partial<StoreSettings>;

/** JSON text stored in `Setting.value`. */
export function serializeSettingValue<K extends StoreSettingKey>(key: K, value: StoreSettings[K]): string {
  void key;
  return JSON.stringify(value);
}

/**
 * Value of one stored row, or the default when the row is missing, not JSON
 * or fails validation (a broken row never breaks the storefront).
 */
export function parseSettingValue<K extends StoreSettingKey>(key: K, raw: string | null | undefined): { value: StoreSettings[K]; valid: boolean } {
  if (raw === null || raw === undefined) return { value: DEFAULT_STORE_SETTINGS[key], valid: false };
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return { value: DEFAULT_STORE_SETTINGS[key], valid: false };
  }
  const parsed = storeSettingsShape[key].safeParse(decoded);
  return parsed.success ? { value: parsed.data as StoreSettings[K], valid: true } : { value: DEFAULT_STORE_SETTINGS[key], valid: false };
}

export function isStoreSettingKey(key: string): key is StoreSettingKey {
  return (STORE_SETTING_KEYS as readonly string[]).includes(key);
}

// ---------------------------------------------------------------------------
// Store name per locale (StoreProfile singleton, translatable entity "store")
// ---------------------------------------------------------------------------

/** Column limit of StoreProfileTranslation.storeName. */
export const STORE_NAME_MAX = 100;

/** Line breaks / tabs become one space, other control characters are dropped, then trimmed (idempotent). */
export function cleanStoreName(value: string): string {
  return value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
}

const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** One locale's name: "" = no row (English is required by the object refinement). */
export const storeNameField = z
  .string({ error: formError("invalid") })
  .overwrite(cleanStoreName)
  .max(STORE_NAME_MAX, formError("tooLong", { max: STORE_NAME_MAX }))
  .refine((value) => value === "" || HAS_LETTER_OR_DIGIT.test(value), formError("invalid"));

const storeNameLocale = z.object({ storeName: storeNameField });

/**
 * Store name form (admin Settings): `translations.<locale>.storeName` for every
 * locale. Save rule (Phase 6): empty → no row (English required); changed → saved
 * with needsReview = false; unchanged → keeps its needsReview flag.
 */
export const storeNameFormSchema = z
  .object({
    translations: z.object(Object.fromEntries(LOCALE_CODES.map((code) => [code, storeNameLocale])) as Record<LocaleCode, typeof storeNameLocale>),
  })
  .superRefine((value, ctx) => {
    if (value.translations[DEFAULT_LOCALE].storeName === "") {
      ctx.addIssue({ code: "custom", path: ["translations", DEFAULT_LOCALE, "storeName"], message: formError("required") });
    }
  });

export type StoreNameFormInput = z.input<typeof storeNameFormSchema>;
export type StoreNameFormOutput = z.output<typeof storeNameFormSchema>;

/** Empty store-name form values ("" in every locale). */
export function emptyStoreNameValues(): StoreNameFormInput {
  return { translations: Object.fromEntries(LOCALE_CODES.map((code) => [code, { storeName: "" }])) as StoreNameFormInput["translations"] };
}

// ---------------------------------------------------------------------------
// Display currencies (Currency table) and the locale → currency mapping
// ---------------------------------------------------------------------------

export const CURRENCY_SYMBOL_POSITIONS = ["auto", "before", "after"] as const satisfies readonly CurrencySymbolPosition[];

/**
 * Rate = units of the currency per 1 USD: 0.01 … 10,000,000, at most 6 decimals (the column
 * keeps 8). The lower bound keeps a 1 USD price above zero; placeOrder refuses orders the
 * order columns could not hold (MAX_ORDER_AMOUNT).
 */
export const CURRENCY_RATE_DECIMALS = 6;
export const MIN_CURRENCY_RATE = 0.01;
export const MAX_CURRENCY_RATE = 10_000_000;
/** Order and Currency money columns keep 2 decimals: currencies with a 3-digit minor unit (KWD, BHD, …) are refused. */
export const MAX_CURRENCY_FRACTION_DIGITS = 2;
/** Upper bound of a delivery fee / threshold override in the currency's own units (Decimal(12,2) column). */
export const MAX_CURRENCY_AMOUNT = 1_000_000_000;

const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;

/** Error keys of the currency editor (encoded like the form kit's messages). */
export const currencyError = (
  code: "code" | "unsupported" | "minorUnit" | "taken" | "usdRate" | "usdOverride" | "immutableCode" | "unknownCurrency",
  values?: Record<string, string | number>,
): string => encodeMessage(`admin.settings.currencies.errors.${code}`, values);

/** ISO 4217 codes the runtime knows (Intl.supportedValuesOf; null where the runtime cannot list them). */
const KNOWN_CURRENCY_CODES: ReadonlySet<string> | null = (() => {
  try {
    return typeof Intl.supportedValuesOf === "function" ? new Set(Intl.supportedValuesOf("currency")) : null;
  } catch {
    return null;
  }
})();

/**
 * A real ISO 4217 code: Intl can format it (isSupportedCurrencyCode accepts any three
 * letters) and, where the runtime lists its currencies, it is one of them (so "XYZ" is refused).
 */
export function isKnownCurrencyCode(code: string): boolean {
  return isSupportedCurrencyCode(code) && (KNOWN_CURRENCY_CODES === null || KNOWN_CURRENCY_CODES.has(code));
}

/** ISO 4217 code typed by the admin: trimmed, upper-cased, a currency Intl knows. */
export const currencyCodeField = z
  .string({ error: (issue) => (issue.input == null ? formError("required") : formError("invalid")) })
  .trim()
  .toUpperCase()
  .min(1, formError("required"))
  .regex(CURRENCY_CODE_PATTERN, currencyError("code"))
  .refine(isKnownCurrencyCode, currencyError("unsupported"))
  .refine((code) => currencyFractionDigits(code) <= MAX_CURRENCY_FRACTION_DIGITS, currencyError("minorUnit"));

const rateField = z
  .number({ error: (issue) => (issue.input === null || issue.input === undefined ? formError("required") : formError("number")) })
  .min(MIN_CURRENCY_RATE, formError("min", { min: MIN_CURRENCY_RATE }))
  .max(MAX_CURRENCY_RATE, formError("max", { max: MAX_CURRENCY_RATE }))
  .refine((value) => hasAtMostDecimals(value, CURRENCY_RATE_DECIMALS), formError("decimals", { max: CURRENCY_RATE_DECIMALS }));

/** null = no override (the USD setting converted at the rate). Decimals are checked per currency below. */
const overrideField = z
  .number({ error: formError("number") })
  .min(0, formError("min", { min: 0 }))
  .max(MAX_CURRENCY_AMOUNT, formError("max", { max: MAX_CURRENCY_AMOUNT }))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const roundTo = (value: number, digits: number): number => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * One currency (editor drawer and server action). USD is the base: rate exactly 1
 * and no overrides (its delivery pricing IS the store setting). Overrides may not
 * have more decimals than the currency's minor unit (JPY 0, EUR 2, …).
 */
export const currencyFormSchema = z
  .object({
    code: currencyCodeField,
    symbolPosition: z.enum(CURRENCY_SYMBOL_POSITIONS, { error: formError("option") }),
    rate: rateField,
    deliveryFee: overrideField,
    freeDeliveryThreshold: overrideField,
  })
  .superRefine((value, ctx) => {
    if (value.code === DEFAULT_CURRENCY) {
      if (value.rate !== 1) ctx.addIssue({ code: "custom", path: ["rate"], message: currencyError("usdRate") });
      for (const key of ["deliveryFee", "freeDeliveryThreshold"] as const) {
        if (value[key] !== null) ctx.addIssue({ code: "custom", path: [key], message: currencyError("usdOverride") });
      }
      return;
    }
    const digits = currencyFractionDigits(value.code);
    for (const key of ["deliveryFee", "freeDeliveryThreshold"] as const) {
      const amount = value[key];
      if (amount !== null && !hasAtMostDecimals(amount, digits)) {
        ctx.addIssue({ code: "custom", path: [key], message: formError("decimals", { max: digits }) });
      }
    }
  })
  .transform((value) => {
    const digits = currencyFractionDigits(value.code);
    return {
      ...value,
      rate: roundTo(value.rate, CURRENCY_RATE_DECIMALS),
      deliveryFee: value.deliveryFee === null ? null : roundTo(value.deliveryFee, digits),
      freeDeliveryThreshold: value.freeDeliveryThreshold === null ? null : roundTo(value.freeDeliveryThreshold, digits),
    };
  });

export type CurrencyFormInput = z.input<typeof currencyFormSchema>;
export type CurrencyFormOutput = z.output<typeof currencyFormSchema>;

/** A stored code in requests (delete, mapping values): exactly three upper-case letters. */
export const storedCurrencyCodeField = z.string({ error: formError("option") }).regex(CURRENCY_CODE_PATTERN, formError("option"));

const mappingShape = Object.fromEntries(LOCALE_CODES.map((code) => [code, storedCurrencyCodeField])) as Record<LocaleCode, typeof storedCurrencyCodeField>;

/** Locale → currency code for every storefront locale (the server checks that each code exists). */
export const localeCurrencyFormSchema = z.object({ mapping: z.object(mappingShape) });

export type LocaleCurrencyFormInput = z.input<typeof localeCurrencyFormSchema>;
export type LocaleCurrencyFormOutput = z.output<typeof localeCurrencyFormSchema>;
