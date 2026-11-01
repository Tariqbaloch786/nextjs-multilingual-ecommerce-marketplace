"use client";

import { CheckCheck, CircleCheck, Info, Languages, Sparkles, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { useFormState, useWatch } from "react-hook-form";
import { checkSlug, markReviewedAction, translateEntityAction } from "@/actions/admin/translations";
import { RichTextField, TextareaField, TextField } from "@/components/admin/form/fields";
import { SLUG_PATTERN } from "@/components/admin/form/schema";
import type { ProductEditorOptions, ProductForm, SavedTranslationState } from "@/components/admin/products/editor-types";
import { Callout, EditorSection } from "@/components/admin/products/editor-ui";
import {
  isEmptyTranslation,
  normalizeTranslation,
  PRODUCT_FIELD_LIMITS,
  translationHash,
} from "@/components/admin/products/product-schema";
import { useStoreNames } from "@/components/admin/settings/StoreNamesProvider";
import { useTranslationFeedback } from "@/components/admin/translations/use-translation-feedback";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { SEO_DESCRIPTION_MAX, SEO_TITLE_MAX, SeoCounter, SeoPreview } from "@/components/admin/ui/SeoPreview";
import { Spinner } from "@/components/admin/ui/Spinner";
import { TranslationTabs } from "@/components/admin/ui/TranslationTabs";
import { DEFAULT_LOCALE, getLocaleConfig, LOCALE_CODES, type LocaleCode } from "@/config/site";
import { statusesOf, type TranslationRowState, type TranslationStatus } from "@/lib/admin/translatable";
import type { TranslatedLocale } from "@/lib/admin/translations";
import { richTextToPlainText } from "@/lib/rich-text";
import { slugify, truncateSlug } from "@/lib/slugify";

export interface TranslationsSectionProps {
  form: ProductForm;
  /** null on /new: machine translation needs a saved product. */
  productId: number | null;
  options: ProductEditorOptions;
  saved: Record<LocaleCode, SavedTranslationState>;
  slugTouched: Record<LocaleCode, boolean>;
  onSlugTouched: (locale: LocaleCode) => void;
  /** Rows written by "Translate…": `force` replaces the form values even when they were edited. */
  onTranslated: (entries: readonly TranslatedLocale[], force: boolean) => void;
  onReviewed: (locale: LocaleCode) => void;
}

/** Slug input while typing: lower case, spaces to hyphens (the schema checks the final format). */
const normalizeSlugTyping = (value: string): string => value.toLowerCase().replace(/\s+/g, "-");

/**
 * 6. Translations: one tab per locale (status dots computed live from the form with the
 * registry rule; a stored needsReview row stays amber until that locale is edited or
 * "Mark reviewed" is pressed), the translatable fields of the selected locale, slug
 * auto-fill + availability, "Translate from English" / "Translate N missing" (saved
 * products only) and the search preview. Every locale's fields stay mounted (hidden when
 * inactive) so validation and machine-translation results reach all of them.
 */
export function TranslationsSection({ form, productId, options, saved, slugTouched, onSlugTouched, onTranslated, onReviewed }: TranslationsSectionProps) {
  const t = useTranslations("admin.products.editor.translations");
  const tSections = useTranslations("admin.products.editor.sections");
  const control = form.control;
  const [locale, setLocale] = useState<LocaleCode>(DEFAULT_LOCALE);
  const [busy, setBusy] = useState<LocaleCode | "all" | null>(null);
  const [reviewing, setReviewing] = useState<LocaleCode | null>(null);
  const { failure, notify } = useTranslationFeedback();
  const { confirm, dialog } = useConfirm();
  const translations = useWatch({ control, name: "translations" });
  const { errors, submitCount, isSubmitting } = useFormState({ control });

  const statuses = useMemo<Record<LocaleCode, TranslationStatus>>(() => {
    const rows: Partial<Record<LocaleCode, TranslationRowState>> = {};
    for (const code of LOCALE_CODES) {
      const values = normalizeTranslation(translations?.[code] ?? {});
      if (isEmptyTranslation(values)) continue;
      const unchanged = saved[code].exists && translationHash(values) === saved[code].hash;
      rows[code] = { needsReview: unchanged && saved[code].needsReview, values };
    }
    return statusesOf("product", rows);
  }, [translations, saved]);

  const errorLocales = LOCALE_CODES.filter((code) => Boolean(errors.translations?.[code]));
  const errorKey = errorLocales.join(",");

  // After a submit with errors, show the first language that has them.
  const handledSubmit = useRef(submitCount);
  useEffect(() => {
    if (isSubmitting || submitCount === handledSubmit.current) return;
    handledSubmit.current = submitCount;
    const list = errorKey ? (errorKey.split(",") as LocaleCode[]) : [];
    if (list.length > 0 && !list.includes(locale)) setLocale(list[0]);
  }, [submitCount, isSubmitting, errorKey, locale]);

  const language = (code: LocaleCode) => getLocaleConfig(code).nativeName;
  const englishDirty = () => form.getFieldState("translations.en").isDirty;

  async function translateOne(target: LocaleCode) {
    if (productId === null) return;
    const current = normalizeTranslation(form.getValues(`translations.${target}`));
    if (!isEmptyTranslation(current)) {
      const ok = await confirm({
        title: t("replaceTitle", { language: language(target) }),
        description: t("replaceText", { language: language(target) }),
        confirmLabel: t("replace"),
      });
      if (!ok) return;
    }
    if (englishDirty()) notify.info(t("usesSavedEnglish"));
    setBusy(target);
    const result = await translateEntityAction({ type: "product", id: productId, mode: [target] });
    setBusy(null);
    if (!result.ok) {
      failure(result);
      return;
    }
    onTranslated(result.translated, true);
    notify.success(t("translatedDone", { count: result.translated.length }));
  }

  async function translateMissing() {
    if (productId === null) return;
    if (englishDirty()) notify.info(t("usesSavedEnglish"));
    setBusy("all");
    const result = await translateEntityAction({ type: "product", id: productId, mode: "missing" });
    setBusy(null);
    if (!result.ok) {
      failure(result);
      return;
    }
    onTranslated(result.translated, false);
    notify.success(t("translatedDone", { count: result.translated.length }));
  }

  async function markReviewed(target: LocaleCode) {
    if (productId === null) return;
    setReviewing(target);
    const result = await markReviewedAction({ type: "product", id: productId, locales: [target] });
    setReviewing(null);
    if (!result.ok) {
      failure(result);
      return;
    }
    onReviewed(target);
    notify.success(t("markedReviewed", { language: language(target) }));
  }

  const isNew = productId === null;

  return (
    <EditorSection
      id="translations"
      title={tSections("translations")}
      description={t("description")}
      actions={
        isNew ? (
          <>
            <Button size="sm" icon={Languages} disabled aria-describedby="translations-save-first">
              {t("translateFromEnglish")}
            </Button>
            <Button size="sm" icon={Sparkles} disabled aria-describedby="translations-save-first">
              {t("translateMissing")}
            </Button>
          </>
        ) : undefined
      }
    >
      {isNew && (
        <p id="translations-save-first" className="flex items-start gap-2 text-sm text-muted-foreground">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span>{t("saveFirst")}</span>
        </p>
      )}
      <TranslationTabs
        locales={LOCALE_CODES}
        statuses={statuses}
        value={locale}
        onChange={setLocale}
        onTranslate={isNew ? undefined : translateOne}
        onTranslateAllMissing={isNew ? undefined : translateMissing}
        busyLocale={busy}
        errorLocales={errorLocales}
        readOnly={isNew}
      >
        {LOCALE_CODES.map((code) => (
          <LocaleFields
            key={code}
            form={form}
            locale={code}
            active={code === locale}
            status={statuses[code]}
            productId={productId}
            options={options}
            savedSlug={saved[code].slug}
            touched={slugTouched[code]}
            onSlugTouched={onSlugTouched}
            onMarkReviewed={markReviewed}
            reviewing={reviewing === code}
          />
        ))}
      </TranslationTabs>
      {dialog}
    </EditorSection>
  );
}

interface LocaleFieldsProps {
  form: ProductForm;
  locale: LocaleCode;
  active: boolean;
  status: TranslationStatus;
  productId: number | null;
  options: ProductEditorOptions;
  savedSlug: string | null;
  touched: boolean;
  onSlugTouched: (locale: LocaleCode) => void;
  onMarkReviewed: (locale: LocaleCode) => void;
  reviewing: boolean;
}

type SlugCheck = { slug: string; available: boolean; suggestion: string };

/** The fields of one locale (always mounted; `hidden` unless active). */
function LocaleFields({ form, locale, active, status, productId, options, savedSlug, touched, onSlugTouched, onMarkReviewed, reviewing }: LocaleFieldsProps) {
  const t = useTranslations("admin.products.editor.translations");
  const storeNames = useStoreNames();
  const control = form.control;
  const isEnglish = locale === DEFAULT_LOCALE;
  const slugPath = `translations.${locale}.slug` as const;
  const [name, slug, shortDescription, description, metaTitle, metaDescription] = useWatch({
    control,
    name: [
      `translations.${locale}.name`,
      `translations.${locale}.slug`,
      `translations.${locale}.shortDescription`,
      `translations.${locale}.description`,
      `translations.${locale}.metaTitle`,
      `translations.${locale}.metaDescription`,
    ],
  });
  const [brandId, englishSlug] = useWatch({ control, name: ["brandId", "translations.en.slug"] });
  const brand = options.brands.find((entry) => entry.id === brandId) ?? null;

  // Brand prefix like the seed ("pulsar-…"): new products in English, other locales when the English slug has it.
  const prefix = brand && (isEnglish ? productId === null : (englishSlug ?? "").startsWith(`${brand.slug}-`)) ? brand.slug : null;

  // Auto-fill the slug from the name until the person edits the slug (or the row is stored).
  useEffect(() => {
    if (touched) return;
    let cancelled = false;
    void (async () => {
      let next = await slugify(name ?? "", locale);
      if (next && prefix && next !== prefix && !next.startsWith(`${prefix}-`)) next = truncateSlug(`${prefix}-${next}`);
      if (cancelled || form.getValues(slugPath) === next) return;
      form.setValue(slugPath, next, { shouldDirty: true, shouldValidate: form.getFieldState(slugPath).invalid });
    })();
    return () => {
      cancelled = true;
    };
  }, [name, locale, touched, prefix, form, slugPath]);

  // Live availability (debounced); an auto-filled slug silently takes the free suggestion.
  const [check, setCheck] = useState<SlugCheck | null>(null);
  const checkable = Boolean(slug) && SLUG_PATTERN.test(slug ?? "") && slug !== savedSlug;
  useEffect(() => {
    if (!checkable || !slug) return;
    let stale = false;
    const timer = setTimeout(() => {
      void checkSlug({ kind: "product", locale, slug, excludeId: productId }).then((result) => {
        if (stale || !result.ok || !result.valid) return;
        if (!result.available && !touched && result.suggestion && result.suggestion !== slug) {
          form.setValue(slugPath, result.suggestion, { shouldDirty: true, shouldValidate: form.getFieldState(slugPath).invalid });
          return;
        }
        setCheck({ slug, available: result.available, suggestion: result.suggestion });
      });
    }, 400);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [checkable, slug, locale, productId, touched, form, slugPath]);
  const slugState = !checkable ? null : check && check.slug === slug ? (check.available ? "available" : "taken") : "checking";

  const plainDescription = useMemo(() => richTextToPlainText(description ?? "").replace(/\s+/g, " ").trim(), [description]);
  // The storefront title: the meta title (or "Brand Name") + the layout template " | {storeName}" of this locale.
  const fallbackTitle = name?.trim() ? `${brand ? `${brand.name} ` : ""}${name.trim()}` : "";
  const shownTitle = metaTitle?.trim() || fallbackTitle;
  const pageTitle = shownTitle ? `${shownTitle} | ${storeNames[locale]}` : "";
  const empty = !name && !slug && !shortDescription && !description && !metaTitle && !metaDescription;

  const slugStatus =
    slugState === "checking" ? (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
        <Spinner className="size-3" />
        {t("slugChecking")}
      </p>
    ) : slugState === "available" ? (
      <p className="flex items-center gap-1.5 text-xs text-green-700" aria-live="polite">
        <CircleCheck aria-hidden="true" className="size-3.5" />
        {t("slugAvailable")}
      </p>
    ) : slugState === "taken" && check ? (
      <div className="flex flex-wrap items-center gap-2 text-xs text-amber-800" aria-live="polite">
        <TriangleAlert aria-hidden="true" className="size-3.5" />
        <span>{t("slugTaken")}</span>
        {check.suggestion && (
          <button
            type="button"
            onClick={() => form.setValue(slugPath, check.suggestion, { shouldDirty: true, shouldValidate: true })}
            className="rounded-xs font-medium text-brand-700 underline hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            {t("useSuggestion", { suggestion: check.suggestion })}
          </button>
        )}
      </div>
    ) : null;

  return (
    <div hidden={!active} className="space-y-4">
      {status === "needsReview" && (
        <Callout
          tone="warning"
          icon={<TriangleAlert aria-hidden="true" className="size-4" />}
          action={
            productId !== null ? (
              <Button size="sm" icon={CheckCheck} loading={reviewing} onClick={() => onMarkReviewed(locale)}>
                {t("markReviewed")}
              </Button>
            ) : undefined
          }
        >
          {t("needsReview")}
        </Callout>
      )}
      {!isEnglish && empty && <p className="text-sm text-muted-foreground">{t("optionalLocale")}</p>}
      {isEnglish && <p className="text-sm text-muted-foreground">{t("englishRequired")}</p>}
      <TextField
        control={control}
        name={`translations.${locale}.name`}
        label={t("name")}
        required={isEnglish || !empty}
        lang={locale}
        maxLength={PRODUCT_FIELD_LIMITS.name}
        showCount
      />
      <TextField
        control={control}
        name={slugPath}
        label={t("slug")}
        description={t("slugHint")}
        required={isEnglish || !empty}
        dir="ltr"
        autoComplete="off"
        maxLength={PRODUCT_FIELD_LIMITS.slug}
        normalize={(value) => {
          if (!touched) onSlugTouched(locale);
          return normalizeSlugTyping(value);
        }}
        after={slugStatus}
      />
      <TextareaField
        control={control}
        name={`translations.${locale}.shortDescription`}
        label={t("shortDescription")}
        description={t("shortDescriptionHint")}
        rows={3}
        lang={locale}
        maxLength={PRODUCT_FIELD_LIMITS.shortDescription}
      />
      <RichTextField
        control={control}
        name={`translations.${locale}.description`}
        label={t("descriptionField")}
        description={t("descriptionHint")}
        rows={10}
        lang={locale}
        maxLength={PRODUCT_FIELD_LIMITS.description}
      />
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <TextField
            control={control}
            name={`translations.${locale}.metaTitle`}
            label={t("metaTitle")}
            description={<SeoCounter value={pageTitle} max={SEO_TITLE_MAX} />}
            placeholder={fallbackTitle || undefined}
            lang={locale}
            maxLength={PRODUCT_FIELD_LIMITS.metaTitle}
          />
          <TextareaField
            control={control}
            name={`translations.${locale}.metaDescription`}
            label={t("metaDescription")}
            description={t("metaDescriptionHint", { max: SEO_DESCRIPTION_MAX })}
            rows={3}
            lang={locale}
            maxLength={PRODUCT_FIELD_LIMITS.metaDescription}
          />
        </div>
        <SeoPreview
          title={pageTitle}
          description={metaDescription?.trim() || shortDescription?.trim() || plainDescription}
          url={`${options.siteUrl}/${locale}/p/${slug || "…"}`}
          lang={locale}
          className="self-start"
        />
      </div>
    </div>
  );
}
