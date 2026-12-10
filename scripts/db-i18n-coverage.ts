/**
 * Translation coverage of the database content (SERVER ONLY — imports Prisma).
 *
 * Counts, per translatable entity type and per locale, the entities whose
 * translation is "missing" or "needsReview", with the status rule of the admin
 * Translations page (src/lib/admin/translatable.ts → translationStatusOf):
 *   missing      no row in the locale, or a required field is empty
 *   needsReview  complete row flagged needsReview (machine-translated / not checked)
 *   translated   complete row, reviewed
 * Every entity counts (admin view: inactive ones included). Product images only
 * count when their English alt text is filled in (`conditional: "sourceRequired"`):
 * images without alt text fall back to the product name on the storefront.
 *
 * Used by scripts/check-db-i18n.ts (npm run check:db-i18n) and by db:verify
 * (prisma/seed/verify-translations.ts).
 */
import type { Locale } from "@prisma/client";
import { LOCALE_CODES, type LocaleCode } from "../src/config/site";
import {
  SOURCE_LOCALE,
  TRANSLATABLE_TYPES,
  entityEditHref,
  getEntityDef,
  requiredFieldNames,
  translationStatusOf,
  type TranslatableType,
  type TranslationRowState,
  type TranslationValues,
} from "../src/lib/admin/translatable";
import { fromDbLocale } from "../src/lib/i18n-db";
import { prisma } from "../src/lib/prisma";

interface LoadedRow {
  locale: Locale;
  needsReview: boolean;
  values: TranslationValues;
}

interface LoadedEntity {
  id: number;
  /** Product of a productImage, attribute of an attributeValue (for the admin edit link). */
  parentId: number | null;
  rows: LoadedRow[];
}

const row = (locale: Locale, needsReview: boolean, values: TranslationValues): LoadedRow => ({ locale, needsReview, values });
const ORDER = { id: "asc" } as const;
const REVIEW = { locale: true, needsReview: true } as const;

/** Every entity of each type with the required fields of its translation rows. */
const LOADERS: Record<TranslatableType, () => Promise<LoadedEntity[]>> = {
  product: async () =>
    (await prisma.product.findMany({ orderBy: ORDER, select: { id: true, translations: { select: { ...REVIEW, name: true, slug: true } } } })).map((e) => ({
      id: e.id,
      parentId: null,
      rows: e.translations.map((t) => row(t.locale, t.needsReview, { name: t.name, slug: t.slug })),
    })),
  productImage: async () =>
    (await prisma.productImage.findMany({ orderBy: ORDER, select: { id: true, productId: true, translations: { select: { ...REVIEW, altText: true } } } })).map((e) => ({
      id: e.id,
      parentId: e.productId,
      rows: e.translations.map((t) => row(t.locale, t.needsReview, { altText: t.altText })),
    })),
  category: async () =>
    (await prisma.category.findMany({ orderBy: ORDER, select: { id: true, translations: { select: { ...REVIEW, name: true, slug: true } } } })).map((e) => ({
      id: e.id,
      parentId: null,
      rows: e.translations.map((t) => row(t.locale, t.needsReview, { name: t.name, slug: t.slug })),
    })),
  brand: async () =>
    (await prisma.brand.findMany({ orderBy: ORDER, select: { id: true, translations: { select: { ...REVIEW, name: true } } } })).map((e) => ({
      id: e.id,
      parentId: null,
      rows: e.translations.map((t) => row(t.locale, t.needsReview, { name: t.name })),
    })),
  seller: async () =>
    (await prisma.seller.findMany({ orderBy: ORDER, select: { id: true, translations: { select: { ...REVIEW, name: true } } } })).map((e) => ({
      id: e.id,
      parentId: null,
      rows: e.translations.map((t) => row(t.locale, t.needsReview, { name: t.name })),
    })),
  attribute: async () =>
    (await prisma.attribute.findMany({ orderBy: ORDER, select: { id: true, translations: { select: { ...REVIEW, name: true } } } })).map((e) => ({
      id: e.id,
      parentId: null,
      rows: e.translations.map((t) => row(t.locale, t.needsReview, { name: t.name })),
    })),
  attributeValue: async () =>
    (await prisma.attributeValue.findMany({ orderBy: ORDER, select: { id: true, attributeId: true, translations: { select: { ...REVIEW, value: true } } } })).map((e) => ({
      id: e.id,
      parentId: e.attributeId,
      rows: e.translations.map((t) => row(t.locale, t.needsReview, { value: t.value })),
    })),
  banner: async () =>
    (await prisma.banner.findMany({ orderBy: ORDER, select: { id: true, translations: { select: { ...REVIEW, title: true, imageUrl: true } } } })).map((e) => ({
      id: e.id,
      parentId: null,
      rows: e.translations.map((t) => row(t.locale, t.needsReview, { title: t.title, imageUrl: t.imageUrl })),
    })),
  pickupPoint: async () =>
    (await prisma.pickupPoint.findMany({ orderBy: ORDER, select: { id: true, translations: { select: { ...REVIEW, name: true, address: true, hours: true } } } })).map((e) => ({
      id: e.id,
      parentId: null,
      rows: e.translations.map((t) => row(t.locale, t.needsReview, { name: t.name, address: t.address, hours: t.hours })),
    })),
  store: async () =>
    (await prisma.storeProfile.findMany({ orderBy: ORDER, select: { id: true, translations: { select: { ...REVIEW, storeName: true } } } })).map((e) => ({
      id: e.id,
      parentId: null,
      rows: e.translations.map((t) => row(t.locale, t.needsReview, { storeName: t.storeName })),
    })),
};

/** One entity that is missing / awaiting review in one locale. */
export interface CoverageGap {
  type: TranslatableType;
  id: number;
  locale: LocaleCode;
  /** Locale-less admin page that edits the entity (null: Translations page only). */
  editHref: string | null;
}

export interface LocaleCoverage {
  translated: number;
  needsReview: number;
  missing: number;
}

export interface TypeCoverage {
  type: TranslatableType;
  /** Entities of the type that are part of the translation workload. */
  total: number;
  locales: Record<LocaleCode, LocaleCoverage>;
}

export interface TranslationCoverage {
  types: TypeCoverage[];
  /** Every missing (entity, locale) pair, English included, in type / id / locale order. */
  missing: CoverageGap[];
  needsReview: CoverageGap[];
}

/** Reads every translatable entity and classifies each locale (read-only). */
export async function loadTranslationCoverage(): Promise<TranslationCoverage> {
  const loaded = await Promise.all(TRANSLATABLE_TYPES.map((type) => LOADERS[type]()));
  const missing: CoverageGap[] = [];
  const needsReview: CoverageGap[] = [];
  const types = TRANSLATABLE_TYPES.map((type, index): TypeCoverage => {
    const required = requiredFieldNames(type);
    const sourceRequired = getEntityDef(type).conditional === "sourceRequired";
    const locales = Object.fromEntries(LOCALE_CODES.map((code) => [code, { translated: 0, needsReview: 0, missing: 0 }])) as Record<LocaleCode, LocaleCoverage>;
    let total = 0;
    for (const entity of loaded[index]) {
      const byLocale: Partial<Record<LocaleCode, TranslationRowState>> = {};
      for (const loadedRow of entity.rows) {
        // A required registry field this loader does not read would silently count as empty.
        for (const name of required) {
          if (!Object.prototype.hasOwnProperty.call(loadedRow.values, name)) throw new Error(`db-i18n-coverage: the ${type} loader does not read the required field "${name}"`);
        }
        byLocale[fromDbLocale(loadedRow.locale)] = { needsReview: loadedRow.needsReview, values: loadedRow.values };
      }
      if (sourceRequired && translationStatusOf(type, byLocale[SOURCE_LOCALE]) === "missing") continue;
      total += 1;
      for (const locale of LOCALE_CODES) {
        const status = translationStatusOf(type, byLocale[locale]);
        locales[locale][status] += 1;
        if (status === "translated") continue;
        const gap: CoverageGap = { type, id: entity.id, locale, editHref: entityEditHref(type, entity.id, entity.parentId) };
        (status === "missing" ? missing : needsReview).push(gap);
      }
    }
    return { type, total, locales };
  });
  return { types, missing, needsReview };
}

/** "product:bn" → count. */
export function countByTypeAndLocale(gaps: readonly CoverageGap[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const gap of gaps) counts.set(`${gap.type}:${gap.locale}`, (counts.get(`${gap.type}:${gap.locale}`) ?? 0) + 1);
  return counts;
}

/** Fixed-width text table: one row per entity type, one column per locale, "missing / needs review" per cell. */
export function formatCoverageTable(coverage: TranslationCoverage): string {
  const header = ["type", "total", ...LOCALE_CODES];
  const cell = (entry: LocaleCoverage): string => (entry.missing === 0 && entry.needsReview === 0 ? "-" : `${entry.missing}/${entry.needsReview}`);
  const body = coverage.types.map((t) => [t.type, String(t.total), ...LOCALE_CODES.map((locale) => cell(t.locales[locale]))]);
  const sums = LOCALE_CODES.map((locale): LocaleCoverage => {
    const sum: LocaleCoverage = { translated: 0, needsReview: 0, missing: 0 };
    for (const t of coverage.types) {
      sum.translated += t.locales[locale].translated;
      sum.needsReview += t.locales[locale].needsReview;
      sum.missing += t.locales[locale].missing;
    }
    return sum;
  });
  const totalEntities = coverage.types.reduce((sum, t) => sum + t.total, 0);
  const footer = ["all", String(totalEntities), ...sums.map(cell)];
  const rows = [header, ...body, footer];
  const widths = header.map((_, column) => Math.max(...rows.map((r) => r[column].length)));
  const line = (r: string[]) => r.map((value, column) => (column === 0 ? value.padEnd(widths[column]) : value.padStart(widths[column]))).join("  ");
  const rule = widths.map((w) => "-".repeat(w)).join("  ");
  return [line(header), rule, ...body.map(line), rule, line(footer), "cells: missing/needs review per locale; - = complete"].join("\n");
}

/** "product #12 bn (/admin/products/12)". */
export function describeGap(gap: CoverageGap): string {
  return `${gap.type} #${gap.id} ${gap.locale}${gap.editHref ? ` (${gap.editHref})` : ""}`;
}
