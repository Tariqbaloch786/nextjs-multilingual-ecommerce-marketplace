"use client";

import { AlertTriangle, CheckCheck, Copy, Info, Languages, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useState, type ReactNode } from "react";
import { useWatch } from "react-hook-form";
import { deleteBanner, loadBanner, saveBanner, uploadBannerImage } from "@/actions/admin/banners";
import { markReviewedAction, translateEntityAction } from "@/actions/admin/translations";
import { BannerLinkField } from "@/components/admin/banners/BannerLinkField";
import { BannerPreview } from "@/components/admin/banners/BannerPreview";
import type { BannerPreviewLabels } from "@/components/admin/banners/preview-labels";
import {
  BANNER_POSITIONS,
  BANNER_SUBTITLE_MAX,
  BANNER_TITLE_MAX,
  bannerFormSchema,
  bannerStatus,
  localesWithErrors,
  type BannerFormInput,
  type BannerFormValues,
  type BannerPositionCode,
  type BannerStatus,
} from "@/components/admin/banners/banner-form";
import { AdminForm, useAdminForm, type AdminSubmitResult } from "@/components/admin/form/AdminForm";
import { CustomField, DateTimeField, SelectField, SwitchField, TextField } from "@/components/admin/form/fields";
import { FormActions } from "@/components/admin/form/FormActions";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { useTranslationFeedback } from "@/components/admin/translations/use-translation-feedback";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { ImageUploader, type UploaderImage, type UploadResult } from "@/components/admin/ui/ImageUploader";
import { Drawer } from "@/components/admin/ui/Modal";
import { StatusBadge, type BadgeTone } from "@/components/admin/ui/StatusBadge";
import { TranslationTabs } from "@/components/admin/ui/TranslationTabs";
import type { CategoryTreeNode } from "@/components/admin/ui/tree-utils";
import { DEFAULT_LOCALE, LOCALE_CODES, getLocaleConfig, type LocaleCode } from "@/config/site";
import type { AdminBannerDto } from "@/lib/admin/banners";
import { TARGET_LOCALES, translationStatusOf, type TranslationStatus } from "@/lib/admin/translatable";
import { UPLOAD_ERROR_MESSAGE_KEYS, thumbUrlFor, type UploadErrorCode } from "@/lib/storage/limits";

export const STATUS_TONES: Record<BannerStatus, BadgeTone> = { live: "success", scheduled: "info", expired: "neutral", inactive: "neutral" };

type RowValues = { title: string; subtitle: string; imageUrl: string };

const PREVIEW_DESCRIPTIONS = {
  hero: "preview.description",
  strip: "preview.descriptionStrip",
  sidebar: "preview.descriptionSidebar",
} as const satisfies Record<BannerPositionCode, string>;
const IMAGE_HINTS = {
  hero: "editor.imageHint",
  strip: "editor.imageHintStrip",
  sidebar: "editor.imageHintSidebar",
} as const satisfies Record<BannerPositionCode, string>;
const FIELDS = ["title", "subtitle", "imageUrl"] as const;

function emptyTranslations(): Record<LocaleCode, RowValues> {
  return Object.fromEntries(LOCALE_CODES.map((code) => [code, { title: "", subtitle: "", imageUrl: "" }])) as Record<LocaleCode, RowValues>;
}

/** Form values of a saved banner (or the defaults of a new one). */
export function bannerFormValues(banner: AdminBannerDto | null, position: BannerPositionCode): BannerFormInput {
  const translations = emptyTranslations();
  if (banner) for (const code of LOCALE_CODES) translations[code] = { title: banner.rows[code].title, subtitle: banner.rows[code].subtitle, imageUrl: banner.rows[code].imageUrl };
  return {
    id: banner?.id ?? null,
    position: banner?.position ?? position,
    isActive: banner?.isActive ?? true,
    startsAt: banner?.startsAt ?? null,
    endsAt: banner?.endsAt ?? null,
    link: banner?.link ?? { kind: "none", categoryId: null, productId: null, url: "" },
    translations,
  };
}

const rowOf = (values: Partial<RowValues> | undefined): RowValues => ({ title: values?.title ?? "", subtitle: values?.subtitle ?? "", imageUrl: values?.imageUrl ?? "" });
const differs = (a: RowValues, b: RowValues): boolean => a.title !== b.title || a.subtitle !== b.subtitle || a.imageUrl !== b.imageUrl;
const filled = (row: RowValues): boolean => row.title.trim() !== "" || row.subtitle.trim() !== "" || row.imageUrl !== "";

function Section({ id, title, description, children }: { id: string; title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-4 border-b border-border pb-6 last:border-b-0">
      <div>
        <h3 id={id} className="text-base font-semibold">
          {title}
        </h3>
        {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

export interface BannerEditorProps {
  /** The saved banner, or null to create one. */
  banner: AdminBannerDto | null;
  /** Position of a new banner. */
  defaultPosition: BannerPositionCode;
  tree: readonly CategoryTreeNode[];
  /** Storefront strings around the banner in every language (preview). */
  previewLabels: Record<LocaleCode, BannerPreviewLabels>;
  onClose: () => void;
  /** After a successful save (`created` = it was new; the drawer then switches to editing it). */
  onSaved: (banner: AdminBannerDto, created: boolean) => void;
  onDeleted: (id: number) => void;
}

/**
 * Drawer that creates / edits one banner: placement + schedule, link picker,
 * per-language content (title, subtitle, its own image) in TranslationTabs
 * with live status dots, machine translation from English, "Mark reviewed",
 * and a hero-size preview of the active language.
 */
export function BannerEditorDrawer(props: BannerEditorProps) {
  const t = useTranslations("admin.banners");
  const [saved, setSaved] = useState<AdminBannerDto | null>(props.banner);
  // Remount the form when a different banner (or a fresh copy after "Reload") is edited.
  const [formKey, setFormKey] = useState(0);
  const { confirm, dialog } = useConfirm();
  const [dirty, setDirty] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function close() {
    if (submitting) return;
    if (dirty) {
      const leave = await confirm({ title: t("editor.discardTitle"), description: t("editor.discardText"), confirmLabel: t("editor.discard"), destructive: true });
      if (!leave) return;
    }
    props.onClose();
  }

  return (
    <Drawer
      open
      onClose={() => void close()}
      size="xl"
      dismissible={!submitting}
      title={saved ? t("editor.editTitle") : t("editor.newTitle")}
      description={saved ? (saved.title ? <span lang={saved.titleLocale ?? undefined}>{saved.title}</span> : t("untitled")) : t("editor.newDescription")}
    >
      <BannerForm
        key={formKey}
        {...props}
        saved={saved}
        setSaved={setSaved}
        reload={(fresh) => {
          setSaved(fresh);
          setFormKey((key) => key + 1);
        }}
        onDirtyChange={setDirty}
        onSubmittingChange={setSubmitting}
        // FormActions has already asked about unsaved changes before calling this.
        onCancel={props.onClose}
      />
      {dialog}
    </Drawer>
  );
}

function BannerForm({
  saved,
  setSaved,
  reload,
  defaultPosition,
  tree,
  previewLabels,
  onSaved,
  onDeleted,
  onDirtyChange,
  onSubmittingChange,
  onCancel,
}: BannerEditorProps & {
  saved: AdminBannerDto | null;
  setSaved: (banner: AdminBannerDto) => void;
  reload: (banner: AdminBannerDto) => void;
  onDirtyChange: (dirty: boolean) => void;
  onSubmittingChange: (submitting: boolean) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("admin.banners");
  const tPositions = useTranslations("admin.banners.positions");
  const adminLocale = useLocale() as LocaleCode;
  const notify = useAdminToast();
  const { failure } = useTranslationFeedback();
  const { confirm, dialog } = useConfirm();
  const formId = useId();
  const form = useAdminForm(bannerFormSchema, { defaultValues: bannerFormValues(saved, defaultPosition) });
  const [locale, setLocale] = useState<LocaleCode>(DEFAULT_LOCALE);
  const [busy, setBusy] = useState<LocaleCode | "all" | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const { isDirty, isSubmitting, errors } = form.formState;
  // Report to the drawer (close guard, dismissible) when these flags change.
  useEffect(() => onDirtyChange(isDirty), [isDirty, onDirtyChange]);
  useEffect(() => onSubmittingChange(isSubmitting), [isSubmitting, onSubmittingChange]);

  const watched = useWatch({ control: form.control, name: "translations" });
  const schedule = useWatch({ control: form.control, name: ["isActive", "startsAt", "endsAt", "position"] });
  const current = (code: LocaleCode): RowValues => rowOf(watched?.[code]);
  const savedRow = (code: LocaleCode): RowValues => rowOf(saved?.rows[code]);
  const localeDirty = (code: LocaleCode): boolean => !saved || differs(current(code), savedRow(code));

  /** Live status: needsReview only while the saved row is flagged and the locale is untouched. */
  const statuses = Object.fromEntries(
    LOCALE_CODES.map((code): [LocaleCode, TranslationStatus] => {
      const row = current(code);
      if (!filled(row)) return [code, "missing"];
      const needsReview = Boolean(saved?.rows[code].exists && saved.rows[code].needsReview && !localeDirty(code));
      return [code, translationStatusOf("banner", { needsReview, values: row })];
    }),
  ) as Record<LocaleCode, TranslationStatus>;

  const englishSaved = saved ? saved.rows[DEFAULT_LOCALE] : null;
  const canTranslate = Boolean(saved && englishSaved?.exists && englishSaved.title !== "" && englishSaved.imageUrl !== "");
  const status = bannerStatus({ isActive: Boolean(schedule[0]), startsAt: schedule[1] ?? null, endsAt: schedule[2] ?? null });
  const positionValue = (schedule[3] ?? defaultPosition) as BannerPositionCode;
  const languageOf = (code: LocaleCode) => getLocaleConfig(code).nativeName;

  /** Adopts a fresh copy from the server: translated locales and every untouched part take the new values. */
  function adopt(fresh: AdminBannerDto, translated: readonly LocaleCode[]) {
    for (const code of LOCALE_CODES) {
      if (!translated.includes(code) && localeDirty(code)) continue;
      for (const field of FIELDS) form.resetField(`translations.${code}.${field}`, { defaultValue: fresh.rows[code][field] });
    }
    setSaved(fresh);
  }

  async function translate(mode: "missing" | LocaleCode) {
    if (!saved || busy) return;
    if (localeDirty(DEFAULT_LOCALE)) {
      const go = await confirm({ title: t("editor.unsavedEnglishTitle"), description: t("editor.unsavedEnglishText"), confirmLabel: t("editor.translateAnyway") });
      if (!go) return;
    }
    let locales: LocaleCode[] | undefined;
    if (mode !== "missing") {
      const replacing = localeDirty(mode) ? "unsaved" : statuses[mode] === "translated" ? "reviewed" : null;
      if (replacing) {
        const go = await confirm({
          title: t("editor.replaceTitle"),
          description: t(replacing === "unsaved" ? "editor.replaceUnsavedText" : "editor.replaceReviewedText", { language: languageOf(mode) }),
          confirmLabel: t("editor.replaceConfirm"),
          destructive: true,
        });
        if (!go) return;
      }
    } else {
      // Never overwrite what the admin is typing: only untouched missing locales are filled.
      locales = TARGET_LOCALES.filter((code) => statuses[code] === "missing" && !localeDirty(code));
      if (locales.length === 0) {
        notify.info(t("editor.nothingToTranslate"));
        return;
      }
    }
    setBusy(mode === "missing" ? "all" : mode);
    try {
      const result = await translateEntityAction({ type: "banner", id: saved.id, mode: mode === "missing" ? "missing" : [mode], ...(locales ? { locales } : {}) });
      if (!result.ok) {
        failure(result);
        return;
      }
      const fresh = await loadBanner({ id: saved.id, locale: adminLocale });
      if (!fresh.ok) {
        notify.actionError(fresh.error);
        return;
      }
      const translated = result.translated.map((entry) => entry.locale);
      adopt(fresh.banner, translated);
      notify.success(t("editor.translated", { count: translated.length }));
    } catch {
      notify.actionError("unknown");
    } finally {
      setBusy(null);
    }
  }

  async function markReviewed(code: LocaleCode) {
    if (!saved) return;
    setReviewing(true);
    try {
      const result = await markReviewedAction({ type: "banner", id: saved.id, locales: [code] });
      if (!result.ok) {
        failure(result);
        return;
      }
      setSaved({ ...saved, statuses: result.statuses, rows: { ...saved.rows, [code]: { ...saved.rows[code], needsReview: false } } });
      notify.success(t("editor.reviewed"));
    } catch {
      notify.actionError("unknown");
    } finally {
      setReviewing(false);
    }
  }

  async function reloadLatest() {
    if (!saved) return;
    const fresh = await loadBanner({ id: saved.id, locale: adminLocale });
    if (!fresh.ok) {
      notify.actionError(fresh.error);
      return;
    }
    setConflict(false);
    reload(fresh.banner);
  }

  async function removeBanner() {
    if (!saved) return;
    const go = await confirm({ title: t("deleteTitle"), description: t("deleteText"), confirmLabel: t("actions.delete"), destructive: true });
    if (!go) return;
    setDeleting(true);
    try {
      const result = await deleteBanner({ id: saved.id });
      if (notify.result(result, t("deleted"))) {
        form.reset(form.getValues());
        onDeleted(saved.id);
      }
    } catch {
      notify.actionError("unknown");
    } finally {
      setDeleting(false);
    }
  }

  async function submit(values: BannerFormValues): Promise<AdminSubmitResult> {
    setConflict(false);
    const result = await saveBanner({ values, version: saved?.version ?? null, locale: adminLocale });
    if (!result.ok) {
      if (result.error === "conflict") setConflict(true);
      return result;
    }
    form.reset(bannerFormValues(result.banner, result.banner.position));
    setSaved(result.banner);
    notify.success(result.created ? t("editor.created") : t("editor.saved"));
    onSaved(result.banner, result.created);
    return { ok: true };
  }

  /* ---------------- image of the active locale ---------------- */
  const imageName = `translations.${locale}.imageUrl` as const;
  const uploadTo = async (file: File): Promise<UploadResult> => {
    if (!saved) return { ok: false, error: "not_found" };
    const data = new FormData();
    data.set("kind", "banner");
    data.set("entityId", String(saved.id));
    data.set("file", file);
    try {
      const result = await uploadBannerImage(data);
      if (!result.ok) return { ok: false, error: UPLOAD_ERROR_MESSAGE_KEYS[result.error as UploadErrorCode] ?? result.error };
      return { ok: true, image: { id: result.url, url: result.url, thumbUrl: result.thumbUrl } };
    } catch {
      return { ok: false, error: "unknown" };
    }
  };
  const setImage = (code: LocaleCode, url: string) => {
    form.setValue(`translations.${code}.imageUrl`, url, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
    form.clearErrors(`translations.${code}.imageUrl`);
  };
  const active = current(locale);
  const englishCurrent = current(DEFAULT_LOCALE);
  const englishImage = savedRow(DEFAULT_LOCALE).imageUrl;
  const previewRow = active.title !== "" && active.imageUrl !== "" ? active : englishCurrent;
  const previewIsFallback = locale !== DEFAULT_LOCALE && previewRow === englishCurrent && (englishCurrent.title !== "" || englishCurrent.imageUrl !== "");
  const errorLocales = localesWithErrors(errors as unknown as { translations?: Partial<Record<LocaleCode, unknown>> });
  const savedNeedsReview = Boolean(saved?.rows[locale].exists && saved.rows[locale].needsReview && !localeDirty(locale));

  return (
    <AdminForm form={form} id={formId} onSubmit={submit} resetOnSuccess={false} aria-label={saved ? t("editor.editTitle") : t("editor.newTitle")} className="space-y-6">
      {conflict && (
        <div role="alert" className="flex flex-wrap items-start gap-3 rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <p className="min-w-0 flex-1">{t("editor.conflict")}</p>
          <Button size="sm" icon={RefreshCw} onClick={() => void reloadLatest()}>
            {t("editor.reload")}
          </Button>
        </div>
      )}

      <Section id={`${formId}-placement`} title={t("editor.placement")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            control={form.control}
            name="position"
            label={t("editor.position")}
            description={t(`positionHints.${positionValue}`)}
            options={BANNER_POSITIONS.map((value) => ({ value, label: tPositions(value) }))}
            required
          />
          <div className="space-y-2">
            <SwitchField control={form.control} name="isActive" label={t("editor.active")} description={t("editor.activeHint")} />
            <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {t("editor.statusNow")} <StatusBadge tone={STATUS_TONES[status]}>{t(`status.${status}`)}</StatusBadge>
            </p>
          </div>
          <DateTimeField control={form.control} name="startsAt" label={t("editor.startsAt")} description={t("editor.startsAtHint")} />
          <DateTimeField control={form.control} name="endsAt" label={t("editor.endsAt")} description={t("editor.endsAtHint")} />
        </div>
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          {t("editor.scheduleNote")}
        </p>
      </Section>

      <Section id={`${formId}-link`} title={t("editor.link")} description={t("editor.linkDescription")}>
        <BannerLinkField tree={tree} initialTarget={saved?.linkTarget ?? null} />
      </Section>

      <Section id={`${formId}-content`} title={t("editor.content")} description={t("editor.contentDescription")}>
        {!saved && (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" icon={Languages} disabled>
              {t("editor.translateFromEnglish")}
            </Button>
            <Button size="sm" icon={Sparkles} disabled>
              {t("editor.translateMissing")}
            </Button>
            <p className="text-xs text-muted-foreground">{t("editor.saveFirstTranslate")}</p>
          </div>
        )}
        {saved && !canTranslate && <p className="text-xs text-muted-foreground">{t("editor.englishFirstTranslate")}</p>}
        <TranslationTabs
          locales={LOCALE_CODES}
          statuses={statuses}
          value={locale}
          onChange={setLocale}
          onTranslate={canTranslate ? (code) => translate(code) : undefined}
          onTranslateAllMissing={canTranslate ? () => translate("missing") : undefined}
          busyLocale={busy}
          errorLocales={errorLocales}
        >
          <div className="space-y-4">
            {savedNeedsReview && (
              <div className="flex flex-wrap items-center gap-3 rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <p className="min-w-0 flex-1">{t("editor.needsReviewNote")}</p>
                <Button size="sm" icon={CheckCheck} loading={reviewing} onClick={() => void markReviewed(locale)}>
                  {t("editor.markReviewed")}
                </Button>
              </div>
            )}
            <TextField
              key={`title-${locale}`}
              control={form.control}
              name={`translations.${locale}.title`}
              label={t("editor.titleField")}
              lang={locale}
              maxLength={BANNER_TITLE_MAX}
              showCount
              required={locale === DEFAULT_LOCALE}
            />
            <TextField
              key={`subtitle-${locale}`}
              control={form.control}
              name={`translations.${locale}.subtitle`}
              label={t("editor.subtitleField")}
              lang={locale}
              maxLength={BANNER_SUBTITLE_MAX}
              showCount
            />
            <CustomField
              key={`image-${locale}`}
              control={form.control}
              name={imageName}
              label={t("editor.image")}
              description={saved ? t(IMAGE_HINTS[positionValue]) : undefined}
              required={Boolean(saved) && filled(active)}
              render={({ field }) => {
                const url = typeof field.value === "string" ? field.value : "";
                if (!saved) {
                  return <p className="rounded-sm border border-dashed border-border bg-surface-muted px-3 py-4 text-sm text-muted-foreground">{t("editor.imageAfterSave")}</p>;
                }
                const images: UploaderImage[] = url ? [{ id: url, url, thumbUrl: thumbUrlFor(url) }] : [];
                const code = locale;
                return (
                  <div className="space-y-2">
                    <ImageUploader
                      images={images}
                      multiple={false}
                      altLocales={[]}
                      label={t("editor.imageLabel", { language: languageOf(code) })}
                      onImagesChange={(next) => setImage(code, next[0]?.url ?? "")}
                      upload={uploadTo}
                      remove={async (image) => {
                        if (form.getValues(`translations.${code}.imageUrl`) === image.url) setImage(code, "");
                        return { ok: true };
                      }}
                    />
                    {code !== DEFAULT_LOCALE && url === "" && englishImage !== "" && (
                      <Button size="sm" variant="ghost" icon={Copy} onClick={() => setImage(code, englishImage)}>
                        {t("editor.useEnglishImage")}
                      </Button>
                    )}
                  </div>
                );
              }}
            />
          </div>
        </TranslationTabs>
      </Section>

      <Section id={`${formId}-preview`} title={t("editor.preview")} description={t(PREVIEW_DESCRIPTIONS[positionValue])}>
        <BannerPreview
          position={positionValue}
          imageUrl={previewRow.imageUrl}
          title={previewRow.title}
          subtitle={previewRow.subtitle}
          lang={previewIsFallback ? DEFAULT_LOCALE : locale}
          locale={locale}
          labels={previewLabels[locale]}
        />
        {previewIsFallback && <p className="text-xs text-muted-foreground">{t("preview.fallback", { language: languageOf(locale) })}</p>}
      </Section>

      <FormActions
        onCancel={onCancel}
        saveLabel={saved ? undefined : t("editor.create")}
        extra={
          saved ? (
            <Button size="sm" variant="dangerGhost" icon={Trash2} loading={deleting} onClick={() => void removeBanner()}>
              {t("actions.delete")}
            </Button>
          ) : undefined
        }
      />
      {dialog}
    </AdminForm>
  );
}

