/**
 * Client-safe helpers for the address form, cards and their callers
 * (checkout, account address book). No React, no server imports, so both
 * server and client components can use them.
 *
 *   AddressFormValues           raw strings the form edits ("" = empty)
 *   validateAddressForm(m, v)   runs the shared Zod schema → parsed data or per-field issues
 *   addressToFormValues(dto)    saved address (AddressDto) → form values
 *   emptyAddressFormValues()    blank form, optionally with a country preset
 *   defaultCountryFor(locale)   sensible country preset for a UI locale
 *   countryName / countryOptions  labels from Intl.DisplayNames, sorted by Intl.Collator
 */
import type { ZodError } from "zod";
import type { LocaleCode } from "@/config/site";
import {
  addressFieldsSchema,
  addressInputSchema,
  SUPPORTED_COUNTRIES,
  type AddressFields,
  type AddressValues,
  type CountryCode,
} from "@/lib/validation/address";

/** "courier" = where the parcel goes (checkout); "book" adds the recipient's name and phone. */
export type AddressFormMode = "courier" | "book";

/** Fields of `addressFieldsSchema`, in display order. */
export const COURIER_FIELDS = ["country", "city", "street", "building", "apartment", "postalCode", "comment"] as const;
/** Fields of `addressInputSchema`, in display order. */
export const BOOK_FIELDS = ["fullName", "phone", ...COURIER_FIELDS] as const;

export type AddressFieldName = (typeof BOOK_FIELDS)[number];

/** What the form edits: every field as a plain string ("" when empty). */
export type AddressFormValues = Record<AddressFieldName, string>;

/** Parsed output for a mode: `AddressValues` for "book", `AddressFields` for "courier". */
export type AddressParsed<M extends AddressFormMode> = M extends "book" ? AddressValues : AddressFields;

/** Message keys under `addressForm.errors` that the shared schema can produce. */
export const ADDRESS_ERROR_KEYS = ["required", "tooShort", "tooLong", "phone", "postalCode", "country"] as const;
export type AddressErrorKey = (typeof ADDRESS_ERROR_KEYS)[number];

/** One field's problem: a key under `addressForm.errors` plus the length limit when known. */
export interface AddressFieldIssue {
  key: AddressErrorKey | "invalid";
  min?: number;
  max?: number;
}

export type AddressFieldIssues = Partial<Record<AddressFieldName, AddressFieldIssue>>;

export type AddressValidation<M extends AddressFormMode> =
  | { success: true; data: AddressParsed<M>; issues: AddressFieldIssues }
  | { success: false; issues: AddressFieldIssues };

const FIELD_SET: ReadonlySet<string> = new Set(BOOK_FIELDS);

export function isAddressFieldName(value: string): value is AddressFieldName {
  return FIELD_SET.has(value);
}

export function isAddressErrorKey(value: unknown): value is AddressErrorKey {
  return typeof value === "string" && (ADDRESS_ERROR_KEYS as readonly string[]).includes(value);
}

export function isCountryCode(value: string): value is CountryCode {
  return (SUPPORTED_COUNTRIES as readonly string[]).includes(value);
}

/** The fields a mode renders and validates, in display order. */
export function fieldsFor(mode: AddressFormMode): readonly AddressFieldName[] {
  return mode === "book" ? BOOK_FIELDS : COURIER_FIELDS;
}

const COUNTRY_BY_LOCALE: Record<LocaleCode, CountryCode> = {
  en: "US",
  "pt-BR": "BR",
  ru: "RU",
  bn: "BD",
  es: "ES",
  "zh-CN": "CN",
  de: "DE",
  fr: "FR",
};

/** Country preset for a new address in the given UI locale (the shopper can change it). */
export function defaultCountryFor(locale: LocaleCode): CountryCode {
  return COUNTRY_BY_LOCALE[locale];
}

/** A blank form; pass e.g. `{ country: defaultCountryFor(locale) }` to preset fields. */
export function emptyAddressFormValues(overrides: Partial<AddressFormValues> = {}): AddressFormValues {
  return {
    fullName: "",
    phone: "",
    country: "",
    city: "",
    street: "",
    building: "",
    apartment: "",
    postalCode: "",
    comment: "",
    ...overrides,
  };
}

/** Anything address-shaped (an `AddressDto`, a delivery snapshot, …); null/undefined become "". */
export type AddressLike = Partial<Record<AddressFieldName, string | null | undefined>>;

/** Turns a saved address into form values (e.g. to edit an `AddressDto`). */
export function addressToFormValues(address: AddressLike | null | undefined, overrides: Partial<AddressFormValues> = {}): AddressFormValues {
  const values = emptyAddressFormValues();
  if (address) {
    for (const field of BOOK_FIELDS) values[field] = address[field] ?? "";
  }
  return { ...values, ...overrides };
}

/** First issue per field, as message keys plus length limits. */
export function addressIssues(error: ZodError): AddressFieldIssues {
  const issues: AddressFieldIssues = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "");
    if (!isAddressFieldName(field) || issues[field]) continue;
    const entry: AddressFieldIssue = { key: isAddressErrorKey(issue.message) ? issue.message : "invalid" };
    if (issue.code === "too_small" && typeof issue.minimum === "number") entry.min = issue.minimum;
    if (issue.code === "too_big" && typeof issue.maximum === "number") entry.max = issue.maximum;
    issues[field] = entry;
  }
  return issues;
}

/**
 * Validates form values with the shared schema for `mode`
 * (`addressFieldsSchema` for "courier", `addressInputSchema` for "book").
 * On success `data` is the normalised output (trimmed, phone in E.164,
 * empty optional fields as undefined), ready for a server action.
 */
export function validateAddressForm<M extends AddressFormMode>(mode: M, values: AddressFormValues): AddressValidation<M> {
  const input: Partial<AddressFormValues> = {};
  for (const field of fieldsFor(mode)) input[field] = values[field];
  const result = mode === "book" ? addressInputSchema.safeParse(input) : addressFieldsSchema.safeParse(input);
  if (result.success) return { success: true, data: result.data as AddressParsed<M>, issues: {} };
  return { success: false, issues: addressIssues(result.error) };
}

const displayNamesCache = new Map<string, Intl.DisplayNames | null>();

function regionNames(locale: string): Intl.DisplayNames | null {
  let names = displayNamesCache.get(locale);
  if (names === undefined) {
    try {
      names = new Intl.DisplayNames([locale], { type: "region", fallback: "code" });
    } catch {
      names = null;
    }
    displayNamesCache.set(locale, names);
  }
  return names;
}

/** Localised country name ("DE" → "Allemagne" in fr); falls back to the code. */
export function countryName(locale: string, code: string): string {
  try {
    return regionNames(locale)?.of(code) ?? code;
  } catch {
    return code;
  }
}

export interface CountryOption {
  code: string;
  label: string;
}

/** Countries with localised labels, sorted by label in the locale's collation order. */
export function countryOptions(locale: string, codes: readonly string[] = SUPPORTED_COUNTRIES): CountryOption[] {
  let collator: Intl.Collator;
  try {
    collator = new Intl.Collator(locale);
  } catch {
    collator = new Intl.Collator();
  }
  return codes
    .map((code) => ({ code, label: countryName(locale, code) }))
    .sort((a, b) => collator.compare(a.label, b.label) || a.code.localeCompare(b.code));
}
