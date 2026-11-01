"use client";

import { CheckCheck, ExternalLink, RotateCcw, Save } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import {
  checkSlug,
  loadEntityTranslations,
  markReviewedAction,
  saveTranslation,
  translateEntityAction,
  type TranslationActionResult,
} from "@/actions/admin/translations";
import { TranslationField } from "@/components/admin/translations/TranslationField";
import { useTranslationFeedback } from "@/components/admin/translations/use-translation-feedback";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { Drawer } from "@/components/admin/ui/Modal";
import { Spinner } from "@/components/admin/ui/Spinner";
import { TranslationTabs } from "@/components/admin/ui/TranslationTabs";
import { LOCALE_CODES, getLocaleConfig, isLocaleCode, type LocaleCode } from "@/config/site";
import { Link } from "@/i18n/navigation";
import {
  SOURCE_LOCALE,
  TARGET_LOCALES,
  formatEntityKey,
  getEntityDef,
  translationStatusOf,
  type TranslatableType,
  type TranslationStatus,
  type TranslationValues,
} from "@/lib/admin/translatable";
import type { EntityTranslationLocale, EntityTranslations, TranslateEntityResult } from "@/lib/admin/translations";

export interface EditorTarget {
  type: TranslatableType;
  id: number;
  /** Tab to open first (default: the first language that needs work). */
  locale: LocaleCode | null;
}

/** What changed, so the table row can update without a reload. */
export interface EditorChange {
  statuses: Record<LocaleCode, TranslationStatus>;
  locales: Partial<Record<LocaleCode, Pick<EntityTranslationLocale, "exists" | "needsReview" | "values">>>;
}

type Drafts = Partial<Record<LocaleCode, Record<string, string>>>;
type Busy = "save" | "review" | "all" | LocaleCode | null;
type SlugState = { locale: LocaleCode; field: string; state: "checking" | "available" | "taken" | "invalid"; suggestion: string };

function omitLocale<T>(record: Partial<Record<LocaleCode, T>>, locale: LocaleCode): Partial<Record<LocaleCode, T>> {
  const next = { ...record };
  delete next[locale];
  return next;
}

function firstLocaleToWork(entity: EntityTranslations): LocaleCode {
  return TARGET_LOCALES.find((locale) => entity.statuses[locale] !== "translated") ?? TARGET_LOCALES[0] ?? SOURCE_LOCALE;
}

/**
 * Side panel that edits every language of one entity: TranslationTabs with status dots,
 * the English source next to each field, "Translate from English" per language (asks
 * before replacing a reviewed text or unsaved edits), "Translate all missing", Save /
 * Save and mark reviewed / Mark reviewed. Saves are optimistic (the new values and
 * status show at once and roll back with the server's field errors on failure). Edits
 * are kept per language while switching tabs; closing with unsaved edits asks first.
 */
export function TranslationEditorDrawer({
  target,
  onClose,
  onChange,
}: {
  target: EditorTarget;
  /** `changed` = something was saved (the page may refresh its numbers). */
  onClose: (changed: boolean) => void;
  onChange: (key: string, change: EditorChange) => void;
}) {
  const t = useTranslations("admin.translations");
  const tEntities = useTranslations("admin.entities");
  const { failure, notify } = useTranslationFeedback();
  const { confirm, dialog } = useConfirm();
  const formId = useId();
  const def = getEntityDef(target.type);
  const key = formatEntityKey(target);

  const [entity, setEntity] = useState<EntityTranslations | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "error" | "ready">("loading");
  const [reloadToken, setReloadToken] = useState(0);
  const [locale, setLocale] = useState<LocaleCode>(target.locale ?? TARGET_LOCALES[0] ?? SOURCE_LOCALE);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [errors, setErrors] = useState<Partial<Record<LocaleCode, Record<string, string>>>>({});
  const [busy, setBusy] = useState<Busy>(null);
  const [slug, setSlug] = useState<SlugState | null>(null);
  const changed = useRef(false);
  const pickLocale = useRef(target.locale === null);

  useEffect(() => {
    let cancelled = false;
    void loadEntityTranslations({ type: target.type, id: target.id }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setLoadState("error");
        failure(result);
        return;
      }
      setEntity(result.entity);
      setLoadState("ready");
      if (pickLocale.current) {
        pickLocale.current = false;
        setLocale(firstLocaleToWork(result.entity));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [target.type, target.id, reloadToken, failure]);

  const dirtyLocales = LOCALE_CODES.filter((code) => Object.keys(drafts[code] ?? {}).length > 0);
  const isDirty = (code: LocaleCode) => dirtyLocales.includes(code);
  const languageOf = (code: LocaleCode) => getLocaleConfig(code).nativeName;

  const savedValue = (code: LocaleCode, field: string): string => entity?.locales[code].values[field] ?? "";
  const valueOf = (code: LocaleCode, field: string): string => {
    const draft = drafts[code];
    return draft && field in draft ? draft[field] : savedValue(code, field);
  };

  function setField(code: LocaleCode, field: string, value: string) {
    setDrafts((current) => {
      const next: Record<string, string> = { ...(current[code] ?? {}) };
      if (value === savedValue(code, field)) delete next[field];
      else next[field] = value;
      return Object.keys(next).length > 0 ? { ...current, [code]: next } : omitLocale(current, code);
    });
    setErrors((current) => {
      const forLocale = current[code];
      if (!forLocale?.[field]) return current;
      const next = { ...forLocale };
      delete next[field];
      return { ...current, [code]: next };
    });
  }

  /** Applies saved rows locally and tells the table. */
  function applyLocales(
    statuses: Record<LocaleCode, TranslationStatus>,
    rows: Partial<Record<LocaleCode, Pick<EntityTranslationLocale, "exists" | "needsReview" | "values">>>,
  ) {
    changed.current = true;
    setEntity((current) => {
      if (!current) return current;
      const locales = { ...current.locales };
      for (const code of LOCALE_CODES) {
        const row = rows[code];
        locales[code] = { ...locales[code], ...(row ?? {}), status: statuses[code] };
      }
      return { ...current, statuses, locales };
    });
    onChange(key, { statuses, locales: rows });
  }

  function applyTranslation(result: TranslateEntityResult) {
    const rows: EditorChange["locales"] = {};
    for (const entry of result.translated) rows[entry.locale] = { exists: true, needsReview: true, values: entry.values };
    applyLocales(result.statuses, rows);
  }

  async function save(code: LocaleCode, review: boolean) {
    if (!entity || busy) return;
    const draft = drafts[code] ?? {};
    if (Object.keys(draft).length === 0) {
      if (review) await markReviewed(code);
      return;
    }
    const fields: Record<string, string | null> = {};
    for (const [name, value] of Object.entries(draft)) fields[name] = value.trim() === "" ? null : value;

    // Optimistic: show the saved state at once, roll back on failure.
    const snapshot = entity;
    const previous = entity.locales[code];
    const values: TranslationValues = { ...previous.values, ...fields };
    const needsReview = review ? false : previous.exists ? previous.needsReview : false;
    const status = translationStatusOf(target.type, { needsReview, values });
    setEntity({ ...entity, statuses: { ...entity.statuses, [code]: status }, locales: { ...entity.locales, [code]: { ...previous, exists: true, needsReview, status, values } } });
    setDrafts((current) => omitLocale(current, code));
    setErrors((current) => omitLocale(current, code));
    setBusy("save");
    const result = await saveTranslation({ type: target.type, id: target.id, locale: code, fields, markReviewed: review });
    setBusy(null);
    if (result.ok) {
      applyLocales(result.statuses, { [code]: { exists: true, needsReview: result.needsReview, values: result.values } });
      notify.success(review ? t("editor.reviewed") : t("editor.saved"));
      return;
    }
    setEntity(snapshot);
    setDrafts((current) => ({ ...current, [code]: { ...draft, ...(current[code] ?? {}) } }));
    if (result.fieldErrors) {
      const fieldErrors = result.fieldErrors;
      setErrors((current) => ({ ...current, [code]: fieldErrors }));
    }
    failure(result);
  }

  async function markReviewed(code: LocaleCode) {
    if (!entity || busy) return;
    setBusy("review");
    const result = await markReviewedAction({ type: target.type, id: target.id, locales: [code] });
    setBusy(null);
    if (!result.ok) {
      failure(result);
      return;
    }
    applyLocales(result.statuses, { [code]: { exists: entity.locales[code].exists, needsReview: false, values: entity.locales[code].values } });
    notify.success(t("editor.reviewed"));
  }

  async function runTranslation(
    run: () => Promise<TranslationActionResult<TranslateEntityResult>>,
    busyAs: Busy,
    clearDrafts: readonly LocaleCode[],
  ) {
    setBusy(busyAs);
    const result = await run();
    setBusy(null);
    if (!result.ok) {
      failure(result);
      return;
    }
    applyTranslation(result);
    setDrafts((current) => clearDrafts.reduce((next, code) => omitLocale(next, code), current));
    if (result.translated.length > 0) notify.success(t("editor.translated", { count: result.translated.length }));
    else notify.info(t("editor.translated", { count: 0 }));
  }

  async function translateOne(code: LocaleCode) {
    if (!entity || busy) return;
    const dirty = isDirty(code);
    if (dirty || entity.statuses[code] === "translated") {
      const ok = await confirm({
        title: t("editor.overwriteTitle", { language: languageOf(code) }),
        description: dirty ? t("editor.overwriteDraftDescription", { language: languageOf(code) }) : t("editor.overwriteDescription"),
        confirmLabel: t("editor.overwrite"),
      });
      if (!ok) return;
    }
    await runTranslation(() => translateEntityAction({ type: target.type, id: target.id, mode: [code] }), code, [code]);
  }

  async function translateMissing() {
    if (!entity || busy) return;
    await runTranslation(() => translateEntityAction({ type: target.type, id: target.id, mode: "missing" }), "all", []);
  }

  async function checkSlugOf(code: LocaleCode, field: string) {
    if (!def.slugKind) return;
    const value = valueOf(code, field).trim();
    if (value === "" || value === savedValue(code, field)) {
      setSlug(null);
      return;
    }
    setSlug({ locale: code, field, state: "checking", suggestion: "" });
    const result = await checkSlug({ kind: def.slugKind, locale: code, slug: value, excludeId: target.id });
    if (!result.ok) {
      setSlug(null);
      return;
    }
    if (result.valid && result.slug !== value) setField(code, field, result.slug);
    setSlug({ locale: code, field, state: !result.valid ? "invalid" : result.available ? "available" : "taken", suggestion: result.suggestion });
  }

  async function requestClose() {
    if (busy === "save") return;
    if (dirtyLocales.length > 0) {
      const ok = await confirm({
        title: t("editor.discardTitle"),
        description: t("editor.discardDescription", { languages: dirtyLocales.map(languageOf).join(", ") }),
        confirmLabel: t("editor.discard"),
        cancelLabel: t("editor.keepEditing"),
        destructive: true,
      });
      if (!ok) return;
    }
    onClose(changed.current);
  }

  const typeLabel = tEntities(target.type);
  const title = entity?.label ?? t("untitled", { id: target.id });
  const current = entity?.locales[locale];
  const sourceIncomplete = entity ? entity.statuses[SOURCE_LOCALE] === "missing" : false;
  const readOnlyTranslate = !entity || !entity.applicable || sourceIncomplete;
  const localeErrors = LOCALE_CODES.filter((code) => Object.keys(errors[code] ?? {}).length > 0);
  const statusText = !current
    ? null
    : current.status === "needsReview"
      ? t("editor.rowNeedsReview")
      : current.status === "translated"
        ? t("editor.rowReviewed")
        : t("editor.rowMissing");

  const footer = (
    <div className="flex w-full flex-wrap items-center justify-end gap-2">
      <p className="me-auto min-w-0 text-xs text-muted-foreground" aria-live="polite">
        {isDirty(locale) ? t("editor.unsaved") : statusText}
      </p>
      {current && !isDirty(locale) && current.needsReview && (
        <Button icon={CheckCheck} loading={busy === "review"} disabled={busy !== null} onClick={() => void markReviewed(locale)}>
          {t("editor.markReviewed")}
        </Button>
      )}
      {isDirty(locale) && (
        <>
          <Button icon={CheckCheck} disabled={busy !== null} onClick={() => void save(locale, true)}>
            {t("editor.saveAndReview")}
          </Button>
          <Button variant="primary" type="submit" form={formId} icon={Save} loading={busy === "save"} disabled={busy !== null && busy !== "save"}>
            {t("editor.save")}
          </Button>
        </>
      )}
      <Button variant="ghost" onClick={() => void requestClose()} disabled={busy === "save"}>
        {t("editor.close")}
      </Button>
    </div>
  );

  return (
    <>
      <Drawer
        open
        onClose={() => void requestClose()}
        dismissible={busy !== "save"}
        size="xl"
        title={
          <span className="flex min-w-0 flex-col">
            <span className="text-xs font-medium text-muted-foreground">
              {t("editor.title")} · {typeLabel}
            </span>
            <span lang={entity?.label ? "en" : undefined} className="truncate">
              {title}
            </span>
          </span>
        }
        description={entity?.secondary ?? undefined}
        footer={loadState === "ready" ? footer : undefined}
      >
        {loadState === "loading" && (
          <p role="status" className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Spinner /> {t("editor.loading")}
          </p>
        )}
        {loadState === "error" && (
          <div role="alert" className="space-y-3 py-10 text-sm">
            <p>{t("editor.loadFailed")}</p>
            <Button
              icon={RotateCcw}
              onClick={() => {
                setLoadState("loading");
                setReloadToken((n) => n + 1);
              }}
            >
              {t("editor.retry")}
            </Button>
          </div>
        )}
        {loadState === "ready" && entity && current && (
          <div className="space-y-4">
            {entity.editHref ? (
              <Link href={entity.editHref} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
                <ExternalLink aria-hidden="true" className="size-4" />
                {t("openEditor", { type: typeLabel })}
              </Link>
            ) : (
              <p className="text-xs text-muted-foreground">{t("noEditor")}</p>
            )}
            {!entity.applicable && (
              <p role="note" className="rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {t("editor.notApplicable")}
              </p>
            )}
            {entity.applicable && sourceIncomplete && (
              <p role="note" className="rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {t("editor.sourceMissing")}
              </p>
            )}
            <TranslationTabs
              locales={LOCALE_CODES}
              statuses={entity.statuses}
              value={locale}
              onChange={setLocale}
              onTranslate={translateOne}
              onTranslateAllMissing={translateMissing}
              busyLocale={busy === "all" ? "all" : busy !== null && isLocaleCode(busy) ? busy : null}
              errorLocales={localeErrors}
              readOnly={readOnlyTranslate}
            >
              <form
                id={formId}
                noValidate
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void save(locale, false);
                }}
              >
                {current.needsReview && current.status !== "missing" && locale !== SOURCE_LOCALE && (
                  <p className="text-xs text-amber-800">{t("editor.machineTranslated")}</p>
                )}
                {def.fields.map((field) => {
                  const slugInfo = slug && slug.locale === locale && slug.field === field.name ? slug : null;
                  return (
                    <TranslationField
                      key={`${locale}:${field.name}`}
                      field={field}
                      locale={locale}
                      value={valueOf(locale, field.name)}
                      source={locale === SOURCE_LOCALE ? undefined : entity.locales[SOURCE_LOCALE].values[field.name]}
                      onChange={(value) => setField(locale, field.name, value)}
                      onBlur={field.kind === "slug" ? () => void checkSlugOf(locale, field.name) : undefined}
                      error={errors[locale]?.[field.name]}
                      disabled={busy === "save"}
                      richText={target.type === "product" && field.name === "description"}
                      after={
                        slugInfo ? (
                          <p role="status" className="flex flex-wrap items-center gap-2 text-xs">
                            {slugInfo.state === "checking" && (
                              <span className="flex items-center gap-1.5 text-muted-foreground">
                                <Spinner className="size-3" /> {t("editor.checkingSlug")}
                              </span>
                            )}
                            {slugInfo.state === "available" && <span className="text-green-700">{t("editor.slugAvailable")}</span>}
                            {slugInfo.state === "invalid" && <span className="text-danger">{t("editor.slugInvalid")}</span>}
                            {slugInfo.state === "taken" && (
                              <>
                                <span className="text-danger">{t("editor.slugTaken", { suggestion: slugInfo.suggestion })}</span>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    setField(locale, field.name, slugInfo.suggestion);
                                    setSlug({ ...slugInfo, state: "available" });
                                  }}
                                >
                                  {t("editor.useSuggestion", { suggestion: slugInfo.suggestion })}
                                </Button>
                              </>
                            )}
                          </p>
                        ) : undefined
                      }
                    />
                  );
                })}
              </form>
            </TranslationTabs>
          </div>
        )}
      </Drawer>
      {dialog}
    </>
  );
}
