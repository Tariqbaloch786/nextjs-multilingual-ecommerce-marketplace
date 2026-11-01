"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState, type ReactNode } from "react";
import { useFormState, useWatch, type FieldValues, type Path, type PathValue, type UseFormReturn } from "react-hook-form";
import { markReviewedAction, translateEntityAction } from "@/actions/admin/translations";
import { liveStatuses, localeChanged, type LocaleValues, type TranslationBaseline } from "@/components/admin/catalog/translation-state";
import { useTranslationFeedback } from "@/components/admin/translations/use-translation-feedback";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { LOCALE_CODES, getLocaleConfig, type LocaleCode } from "@/config/site";
import { SOURCE_LOCALE, fieldNames, type TranslatableType, type TranslationStatus } from "@/lib/admin/translatable";

export type TranslationBusy = LocaleCode | "all" | "review" | null;

export interface EntityTranslationsState {
  /** Catalog types (categories, brands, attributes, values) and the store name (admin Settings). */
  type: TranslatableType;
  /** null while the entity is not saved yet (machine translation needs the saved English row). */
  entityId: number | null;
  locale: LocaleCode;
  setLocale: (locale: LocaleCode) => void;
  /** Live statuses from the form values (see translation-state.ts). */
  statuses: Record<LocaleCode, TranslationStatus>;
  /** Locales whose fields have validation errors. */
  errorLocales: LocaleCode[];
  busy: TranslationBusy;
  translateOne: (locale: LocaleCode) => Promise<void>;
  translateMissing: () => Promise<void>;
  markReviewed: (locale: LocaleCode) => Promise<void>;
  /** Confirmation dialog of the hook; render it once. */
  dialog: ReactNode;
}

export interface EntityTranslationsOptions<TValues extends FieldValues, TOut> {
  /** Catalog types (categories, brands, attributes, values) and the store name (admin Settings). */
  type: TranslatableType;
  entityId: number | null;
  form: UseFormReturn<TValues, unknown, TOut>;
  /** What the database holds per locale (editor data). */
  initialBaseline: TranslationBaseline;
  /** Machine translation / review wrote rows (refresh the list behind the drawer). */
  onServerChange?: () => void;
  /** Locales whose form fields were replaced by machine translation (e.g. mark their slugs as edited). */
  onTranslated?: (locales: LocaleCode[]) => void;
}

/**
 * Translation-tab state of a catalog editor (categories, brands, attributes, values):
 *   - live status dots computed from the form values (needsReview only while unchanged);
 *   - "Translate from English" for one locale (asks before replacing unsaved edits or a
 *     reviewed text) and "Translate N missing" through F3's translateEntityAction — the
 *     returned rows go straight into the form (unsaved edits in other locales stay) and
 *     those locales turn amber;
 *   - "Mark reviewed" through F3's markReviewedAction.
 * Machine translation needs the saved English row: on a new entity the buttons are
 * shown disabled (EditorTranslationTabs) and unsaved English edits are refused.
 */
export function useEntityTranslations<TValues extends FieldValues, TOut>({
  type,
  entityId,
  form,
  initialBaseline,
  onServerChange,
  onTranslated,
}: EntityTranslationsOptions<TValues, TOut>): EntityTranslationsState {
  const t = useTranslations("admin.categories.shared");
  const tEditor = useTranslations("admin.translations.editor");
  const { failure, notify } = useTranslationFeedback();
  const { confirm, dialog } = useConfirm();
  const [locale, setLocale] = useState<LocaleCode>(SOURCE_LOCALE);
  const [baseline, setBaseline] = useState<TranslationBaseline>(initialBaseline);
  const [baselineSource, setBaselineSource] = useState<TranslationBaseline>(initialBaseline);
  const [busy, setBusy] = useState<TranslationBusy>(null);
  // A new baseline object (the editor (re)loaded an entity) replaces the local one.
  if (baselineSource !== initialBaseline) {
    setBaselineSource(initialBaseline);
    setBaseline(initialBaseline);
  }

  const translationsPath = "translations" as Path<TValues>;
  const watched = useWatch({ control: form.control, name: translationsPath }) as unknown as Partial<Record<LocaleCode, LocaleValues>> | undefined;
  const statuses = useMemo(() => liveStatuses(type, watched, baseline), [type, watched, baseline]);
  const { errors } = useFormState({ control: form.control, name: translationsPath });
  const translationErrors = (errors as unknown as { translations?: Partial<Record<LocaleCode, unknown>> }).translations;
  const errorLocales = LOCALE_CODES.filter((code) => Boolean(translationErrors?.[code]));

  const currentValues = () => form.getValues(translationsPath) as unknown as Record<LocaleCode, Record<string, string>>;
  const pathOf = (code: LocaleCode, field: string) => `translations.${code}.${field}` as Path<TValues>;

  function apply(rows: readonly { locale: LocaleCode; values: Record<string, string | null> }[], keepEdited: boolean) {
    const values = currentValues();
    const written: LocaleCode[] = [];
    const nextBaseline: Partial<TranslationBaseline> = {};
    for (const row of rows) {
      const clean: Record<string, string> = {};
      for (const name of fieldNames(type)) clean[name] = row.values[name] ?? "";
      nextBaseline[row.locale] = { exists: true, needsReview: true, values: clean };
      // "Translate missing" never replaces what the person typed in a locale meanwhile.
      if (keepEdited && localeChanged(type, values[row.locale], baseline[row.locale])) continue;
      for (const name of fieldNames(type)) {
        form.resetField(pathOf(row.locale, name), { defaultValue: clean[name] as PathValue<TValues, Path<TValues>> });
      }
      written.push(row.locale);
    }
    setBaseline((current) => ({ ...current, ...nextBaseline }));
    if (written.length > 0) onTranslated?.(written);
  }

  async function run(mode: "missing" | [LocaleCode], busyAs: Exclude<TranslationBusy, "review" | null>) {
    if (entityId === null) {
      notify.info(t("saveFirstTranslate"));
      return;
    }
    if (busy !== null) return;
    if (localeChanged(type, currentValues()[SOURCE_LOCALE], baseline[SOURCE_LOCALE])) {
      notify.info(t("saveEnglishFirst"));
      return;
    }
    setBusy(busyAs);
    const result = await translateEntityAction({ type, id: entityId, mode });
    setBusy(null);
    if (!result.ok) {
      failure(result);
      return;
    }
    apply(result.translated, mode === "missing");
    if (result.translated.length > 0) {
      notify.success(tEditor("translated", { count: result.translated.length }));
      onServerChange?.();
    } else {
      notify.info(tEditor("translated", { count: 0 }));
    }
  }

  async function translateOne(code: LocaleCode) {
    if (code === SOURCE_LOCALE || busy !== null) return;
    if (entityId !== null) {
      const dirty = localeChanged(type, currentValues()[code], baseline[code]);
      if (dirty || statuses[code] === "translated") {
        const language = getLocaleConfig(code).nativeName;
        const ok = await confirm({
          title: tEditor("overwriteTitle", { language }),
          description: dirty ? tEditor("overwriteDraftDescription", { language }) : tEditor("overwriteDescription"),
          confirmLabel: tEditor("overwrite"),
        });
        if (!ok) return;
      }
    }
    await run([code], code);
  }

  async function markReviewed(code: LocaleCode) {
    if (entityId === null || busy !== null) return;
    setBusy("review");
    const result = await markReviewedAction({ type, id: entityId, locales: [code] });
    setBusy(null);
    if (!result.ok) {
      failure(result);
      return;
    }
    setBaseline((current) => ({ ...current, [code]: { ...current[code], needsReview: false } }));
    notify.success(tEditor("reviewed"));
    onServerChange?.();
  }

  return {
    type,
    entityId,
    locale,
    setLocale,
    statuses,
    errorLocales,
    busy,
    translateOne,
    translateMissing: () => run("missing", "all"),
    markReviewed,
    dialog,
  };
}
