import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LOCALE_CODES, type LocaleCode } from "../../src/config/site";
import en from "./i18n/en.json";

/** Shape shared by prisma/seed/i18n/<locale>.json (en.json is canonical). */
export interface SeedDictionary {
  attributes: Record<string, string>;
  attributeValues: {
    season: Record<string, string>;
    fit: Record<string, string>;
    connectivity: Record<string, string>;
  };
  /** Unit formats with a {n} placeholder, e.g. "{n} GB". */
  units: { gb: string; tb: string; mah: string; inch: string };
  categories: Record<string, { name: string; slug: string }>;
  productTypes: Record<string, { name: string; slug: string }>;
  colors: Record<string, { name: string; slug: string }>;
  sizes: Record<string, string>;
  materials: Record<string, string>;
  brands: Record<string, { description: string }>;
  sellers: Record<string, { name: string; about: string }>;
  banners: Record<string, { title: string; subtitle: string }>;
  pickupPoints: Record<string, { name: string; address: string; hours: string }>;
  /** Demo review / Q&A texts written in this locale (same array lengths in every locale). */
  reviews: {
    names: string[];
    positive: string[];
    neutral: string[];
    negative: string[];
    questions: string[];
    answers: string[];
  };
  templates: {
    productName: string;
    productNameNoColor: string;
    productNameWithStorage: string;
    shortDescription: string;
    colorPart: string;
    materialPart: string;
    storagePart: string;
    description: string;
    materialSentence: string;
    productMetaTitle: string;
    productMetaDescription: string;
    categoryMetaTitle: string;
    categoryMetaDescription: string;
  };
}

const CANONICAL: SeedDictionary = en;
const I18N_DIR = join(__dirname, "i18n");

function flattenKeys(value: unknown, prefix = "", out: string[] = []): string[] {
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      flattenKeys(child, prefix ? `${prefix}.${key}` : key, out);
    }
  } else {
    out.push(prefix);
  }
  return out;
}

/**
 * Loads every locale dictionary and fails loudly when one is missing keys,
 * has extra keys or contains empty strings — the seed must never silently
 * fall back to English for a supported locale.
 */
export function loadDictionaries(): Record<LocaleCode, SeedDictionary> {
  const canonicalKeys = flattenKeys(CANONICAL);
  const canonicalSet = new Set(canonicalKeys);
  const result = {} as Record<LocaleCode, SeedDictionary>;
  const problems: string[] = [];

  for (const locale of LOCALE_CODES) {
    const file = join(I18N_DIR, `${locale}.json`);
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
    } catch (error) {
      problems.push(`${locale}: cannot read ${file} (${(error as Error).message})`);
      continue;
    }
    const keys = flattenKeys(parsed);
    const keySet = new Set(keys);
    for (const key of canonicalKeys) if (!keySet.has(key)) problems.push(`${locale}: missing ${key}`);
    for (const key of keys) if (!canonicalSet.has(key)) problems.push(`${locale}: unexpected ${key}`);
    result[locale] = parsed as SeedDictionary;
  }

  if (problems.length > 0) {
    throw new Error(`Seed dictionaries are inconsistent:\n  ${problems.slice(0, 40).join("\n  ")}`);
  }
  return result;
}

/** Replaces `{placeholder}` tokens; throws on a placeholder that was not supplied. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-zA-Z]+)\}/g, (_match, key: string) => {
    const value = values[key];
    if (value === undefined) {
      throw new Error(`Template "${template}" uses {${key}} but no value was provided`);
    }
    return value;
  });
}
