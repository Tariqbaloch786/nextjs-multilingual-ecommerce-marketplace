/**
 * Live translation statuses of a catalog editor form (ISOMORPHIC: pure functions).
 *
 * The editors keep a per-locale BASELINE: what the database holds for that locale
 * (row exists, needsReview flag, field values). The status shown on a tab is computed
 * from the CURRENT form values with the registry rule (translationStatusOf), where the
 * saved needsReview flag only counts while the locale still equals its baseline — the
 * same rule the save transaction applies (a locale whose values changed is written
 * with needsReview = false, unchanged locales keep their flag).
 */
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import { fieldNames, translationStatusOf, type TranslatableType, type TranslationStatus } from "@/lib/admin/translatable";

export interface BaselineLocale {
  exists: boolean;
  needsReview: boolean;
  /** Every field of the type ("" when empty). */
  values: Record<string, string>;
}

export type TranslationBaseline = Record<LocaleCode, BaselineLocale>;

/** Form values of one locale (missing fields count as empty). */
export type LocaleValues = Readonly<Record<string, string | null | undefined>> | undefined;

const norm = (value: string | null | undefined): string => (value ?? "").trim();

/** True when the form values of a locale differ from its baseline (trimmed comparison). */
export function localeChanged(type: TranslatableType, values: LocaleValues, baseline: BaselineLocale): boolean {
  return fieldNames(type).some((name) => norm(values?.[name]) !== norm(baseline.values[name]));
}

/** True when every translatable field of the locale is empty. */
export function localeEmpty(type: TranslatableType, values: LocaleValues): boolean {
  return fieldNames(type).every((name) => norm(values?.[name]) === "");
}

/** Status of one locale from the live form values. */
export function liveStatus(type: TranslatableType, values: LocaleValues, baseline: BaselineLocale): TranslationStatus {
  if (localeEmpty(type, values)) return "missing";
  const needsReview = baseline.exists && baseline.needsReview && !localeChanged(type, values, baseline);
  const row: Record<string, string> = {};
  for (const name of fieldNames(type)) row[name] = norm(values?.[name]);
  return translationStatusOf(type, { needsReview, values: row });
}

/** Status of every locale from the live form values. */
export function liveStatuses(
  type: TranslatableType,
  values: Readonly<Partial<Record<LocaleCode, LocaleValues>>> | undefined,
  baseline: TranslationBaseline,
): Record<LocaleCode, TranslationStatus> {
  const out = {} as Record<LocaleCode, TranslationStatus>;
  for (const locale of LOCALE_CODES) out[locale] = liveStatus(type, values?.[locale], baseline[locale]);
  return out;
}

/** Counts for compact summaries (tree rows, tables). */
export function statusCounts(statuses: Readonly<Record<LocaleCode, TranslationStatus>>): { complete: number; review: number; missing: number; total: number } {
  let complete = 0;
  let review = 0;
  let missing = 0;
  for (const locale of LOCALE_CODES) {
    const status = statuses[locale];
    if (status === "translated") complete += 1;
    else if (status === "needsReview") review += 1;
    else missing += 1;
  }
  return { complete, review, missing, total: LOCALE_CODES.length };
}

/** Baseline of an entity that is not saved yet (no rows). */
export function emptyBaseline(type: TranslatableType): TranslationBaseline {
  const out = {} as TranslationBaseline;
  for (const locale of LOCALE_CODES) out[locale] = { exists: false, needsReview: false, values: Object.fromEntries(fieldNames(type).map((name) => [name, ""])) };
  return out;
}

/** Baseline from the editor data the server sends (TranslationStatesOf<T>). */
export function baselineFrom(states: Readonly<Record<LocaleCode, { exists: boolean; needsReview: boolean; values: Readonly<Record<string, string>> }>>): TranslationBaseline {
  const out = {} as TranslationBaseline;
  for (const locale of LOCALE_CODES) {
    const state = states[locale];
    out[locale] = { exists: state.exists, needsReview: state.needsReview, values: { ...state.values } };
  }
  return out;
}
