"use client";

import { RotateCcw, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useState } from "react";
import { useWatch } from "react-hook-form";
import { loadCategoryEditor, saveCategoryAction, setCategoryImageAction, type CatalogActionFailure } from "@/actions/admin/catalog";
import { checkSlug } from "@/actions/admin/translations";
import { categoryIcon, CATEGORY_ICON_KEYS, isCategoryIconKey } from "@/components/admin/catalog/category-icons";
import { heightOf, indexCategories, MAX_CATEGORY_DEPTH, subtreeOf } from "@/components/admin/catalog/category-rules";
import { EditorFooter, EditorLoadState, EditorSection, useEditorCloseGuard, type EditorLoad } from "@/components/admin/catalog/editor-chrome";
import { EditorTranslationTabs } from "@/components/admin/catalog/EditorTranslationTabs";
import { EntityImageField } from "@/components/admin/catalog/EntityImageField";
import { categoryFormSchema, emptyTranslations, translationValuesOf, type CategoryFormOutput, type CategoryFormValues } from "@/components/admin/catalog/schemas";
import { SlugField } from "@/components/admin/catalog/SlugField";
import { baselineFrom, emptyBaseline, type TranslationBaseline } from "@/components/admin/catalog/translation-state";
import { useEntityTranslations } from "@/components/admin/catalog/use-entity-translations";
import { AdminForm, useAdminForm, type AdminSubmitResult } from "@/components/admin/form/AdminForm";
import { CategoryTreeField, SelectField, SwitchField, TextareaField, TextField } from "@/components/admin/form/fields";
import { useStoreNames } from "@/components/admin/settings/StoreNamesProvider";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { Drawer } from "@/components/admin/ui/Modal";
import { SeoCounter, SeoPreview, SEO_DESCRIPTION_MAX, SEO_TITLE_MAX } from "@/components/admin/ui/SeoPreview";
import type { CategoryTreeNode } from "@/components/admin/ui/tree-utils";
import { LOCALE_CODES, type LocaleCode } from "@/config/site";
import type { AdminCategoryRow, CategoryEditorData } from "@/lib/admin/catalog";
import { SOURCE_LOCALE } from "@/lib/admin/translatable";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/+$/, "");

export type CategoryEditorTarget = { kind: "edit"; id: number } | { kind: "new"; parentId: number | null };

const EMPTY_BASELINE: TranslationBaseline = emptyBaseline("category");

function defaultsOf(data: CategoryEditorData | null, parentId: number | null): CategoryFormValues {
  if (!data) return { parentId, iconKey: null, isActive: true, translations: emptyTranslations("category") };
  return { parentId: data.parentId, iconKey: data.iconKey, isActive: data.isActive, translations: translationValuesOf(data.translations) };
}

/** Locales whose slug follows the name (no saved slug yet). */
function autoSlugsOf(data: CategoryEditorData | null): Record<LocaleCode, boolean> {
  const out = {} as Record<LocaleCode, boolean>;
  for (const code of LOCALE_CODES) out[code] = !data || data.translations[code].values.slug.trim() === "";
  return out;
}

/** Message key for a failed save (reason-specific when the server gives one). */
export function categoryFailureMessage(result: CatalogActionFailure): string | undefined {
  if (result.reason === "cycle" || result.reason === "depth" || result.reason === "parentHasProducts" || result.reason === "stale") return `admin.categories.errors.${result.reason}`;
  if (result.error === "not_found") return "admin.categories.errors.notFound";
  return undefined;
}

/**
 * Category editor (drawer): parent (tree picker without the category's own subtree,
 * categories with products or levels that would not fit), icon, visibility, image
 * (saved categories), and translation tabs with name, slug (auto from the name until
 * edited, live availability), SEO title / description and a search preview.
 * Create → the drawer switches to the new category (image and translations become
 * available); update → reloads the saved state (generated slugs, review flags).
 */
export function CategoryEditorDrawer({
  target,
  rows,
  tree,
  onClose,
  onSaved,
  onDelete,
  onChanged,
}: {
  target: CategoryEditorTarget;
  rows: readonly AdminCategoryRow[];
  tree: readonly CategoryTreeNode[];
  onClose: () => void;
  /** Saved (created or updated): refresh the tree; a created category opens in edit mode. */
  onSaved: (id: number, created: boolean) => void;
  onDelete: (id: number) => void;
  /** Image / translation changes written outside the form. */
  onChanged: () => void;
}) {
  const t = useTranslations("admin.categories");
  const tFields = useTranslations("admin.translations.fields");
  const storeNames = useStoreNames();
  /** The storefront <title>: meta title (or name) + the layout template " | {storeName}" of the locale. */
  const pageTitleOf = (code: LocaleCode, title: string | null | undefined): string => (title?.trim() ? `${title.trim()} | ${storeNames[code]}` : "");
  const notify = useAdminToast();
  const formId = useId();
  const editId = target.kind === "edit" ? target.id : null;
  const newParent = target.kind === "new" ? target.parentId : null;

  const [load, setLoad] = useState<EditorLoad<CategoryEditorData | null>>(target.kind === "new" ? { status: "ready", data: null } : { status: "loading" });
  const [reloadToken, setReloadToken] = useState(0);
  const [conflict, setConflict] = useState(false);
  const data = load.status === "ready" ? load.data : null;

  const form = useAdminForm(categoryFormSchema, { defaultValues: defaultsOf(null, newParent) });
  const [autoSlug, setAutoSlug] = useState<Record<LocaleCode, boolean>>(() => autoSlugsOf(null));
  const baseline = useMemo(() => (data ? baselineFrom(data.translations) : EMPTY_BASELINE), [data]);

  useEffect(() => {
    if (editId === null) {
      setLoad({ status: "ready", data: null });
      form.reset(defaultsOf(null, newParent));
      setAutoSlug(autoSlugsOf(null));
      return;
    }
    let cancelled = false;
    setLoad({ status: "loading" });
    void loadCategoryEditor({ id: editId }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setLoad({ status: "error", notFound: result.error === "not_found" });
        if (result.error !== "not_found") notify.actionError(result.error);
        return;
      }
      form.reset(defaultsOf(result.data, null));
      setAutoSlug(autoSlugsOf(result.data));
      setConflict(false);
      setLoad({ status: "ready", data: result.data });
    });
    return () => {
      cancelled = true;
    };
    // form / notify are stable; reload on a new id or an explicit reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId, newParent, reloadToken]);

  const tabs = useEntityTranslations({
    type: "category",
    entityId: data?.id ?? null,
    form,
    initialBaseline: baseline,
    onServerChange: onChanged,
    onTranslated: (locales) => setAutoSlug((current) => ({ ...current, ...Object.fromEntries(locales.map((code) => [code, false])) })),
  });
  const { requestClose, dialog, isDirty, isSubmitting } = useEditorCloseGuard(form.control, onClose);

  const locale = tabs.locale;
  const localeValues = useWatch({ control: form.control, name: `translations.${locale}` });
  const iconKey = useWatch({ control: form.control, name: "iconKey" });

  // Parent choices: not the own subtree, not a category with products (other than the
  // current parent), and only levels where the category (with its subtree) still fits.
  const placement = useMemo(() => {
    const index = indexCategories(rows);
    const own = editId !== null ? subtreeOf(index, editId) : new Set<number>();
    const currentParent = editId !== null ? (index.byId.get(editId)?.parentId ?? null) : null;
    const disabled = new Set<number>(own);
    for (const row of rows) if (row.directProducts > 0 && row.id !== currentParent) disabled.add(row.id);
    const height = editId !== null && index.byId.has(editId) ? heightOf(index, editId) : 1;
    return { disabledIds: [...disabled], maxLevel: MAX_CATEGORY_DEPTH - height };
  }, [rows, editId]);

  const iconOptions = useMemo(() => {
    const options = CATEGORY_ICON_KEYS.map((key) => ({ value: key, label: t(`icons.${key}`) }));
    // Keep an unknown stored key selectable (it is shown, not offered to others).
    if (data?.iconKey && !isCategoryIconKey(data.iconKey)) options.unshift({ value: data.iconKey as (typeof CATEGORY_ICON_KEYS)[number], label: data.iconKey });
    return options;
  }, [t, data?.iconKey]);
  const Icon = categoryIcon(iconKey);

  async function submit(values: CategoryFormOutput): Promise<AdminSubmitResult> {
    const result = await saveCategoryAction({ id: data?.id ?? null, updatedAt: data?.updatedAt ?? null, values });
    if (!result.ok) {
      if (result.error === "conflict") setConflict(true);
      return { ok: false, error: result.error, fieldErrors: result.fieldErrors, message: categoryFailureMessage(result) };
    }
    notify.success(result.created ? t("editor.created") : t("editor.saved"));
    onSaved(result.id, result.created);
    if (!result.created) setReloadToken((n) => n + 1);
    return { ok: true };
  }

  const parentName = newParent !== null ? rows.find((row) => row.id === newParent)?.name : undefined;
  const editRow = editId !== null ? rows.find((row) => row.id === editId) : undefined;
  const title =
    target.kind === "new" ? (parentName ? t("editor.newChildTitle", { parent: parentName }) : t("editor.newTitle")) : t("editor.editTitle");
  const slugValue = localeValues?.slug ?? "";
  const ready = load.status === "ready";

  return (
    <>
      <Drawer
        open
        size="xl"
        onClose={() => void requestClose()}
        dismissible={!isSubmitting}
        title={
          <span className="flex min-w-0 flex-col">
            <span>{title}</span>
            {editRow && (
              <span lang={editRow.nameLocale ?? undefined} className="truncate text-sm font-normal text-muted-foreground">
                {editRow.name}
              </span>
            )}
          </span>
        }
        footer={
          ready ? (
            <EditorFooter
              formId={formId}
              isDirty={isDirty}
              isSubmitting={isSubmitting}
              onCancel={() => void requestClose()}
              extra={
                data ? (
                  <Button variant="dangerGhost" icon={Trash2} disabled={isSubmitting} onClick={() => onDelete(data.id)}>
                    {t("actions.delete")}
                  </Button>
                ) : undefined
              }
            />
          ) : undefined
        }
      >
        <EditorLoadState
          load={load}
          loadingText={t("editor.loading")}
          failedText={t("editor.loadFailed")}
          notFoundText={t("editor.notFound")}
          onRetry={() => setReloadToken((n) => n + 1)}
        />
        {ready && (
          <div className="space-y-5">
            <AdminForm form={form} id={formId} onSubmit={submit} aria-label={title}>
              {conflict && (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-sm border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  <p className="min-w-0 flex-[1_1_14rem]">{t("errors.stale")}</p>
                  <Button size="sm" icon={RotateCcw} onClick={() => setReloadToken((n) => n + 1)}>
                    {t("editor.reload")}
                  </Button>
                </div>
              )}
              <EditorSection title={t("editor.general")}>
                <CategoryTreeField
                  control={form.control}
                  name="parentId"
                  label={t("editor.parent")}
                  description={t("editor.parentHint")}
                  tree={tree}
                  disabledIds={placement.disabledIds}
                  maxLevel={Math.max(placement.maxLevel, 1)}
                  disabled={placement.maxLevel < 1}
                  allowClear
                  placeholder={t("editor.topLevel")}
                />
                <div className="flex items-end gap-3">
                  <SelectField
                    control={form.control}
                    name="iconKey"
                    label={t("editor.icon")}
                    description={t("editor.iconHint")}
                    options={iconOptions}
                    placeholder={t("editor.noIcon")}
                    className="min-w-0 flex-1"
                  />
                  <span aria-hidden="true" className="mb-px flex size-10 shrink-0 items-center justify-center rounded-sm border border-border bg-surface-muted text-brand-700">
                    {Icon && <Icon className="size-5" />}
                  </span>
                </div>
                <SwitchField control={form.control} name="isActive" label={t("editor.active")} description={t("editor.activeHint")} />
                {data && (
                  <p className="text-xs text-muted-foreground">
                    {t("editor.usage", { total: data.usage.totalProducts, children: data.usage.children })}
                    {data.usage.promos.length > 0 && (
                      <>
                        {" · "}
                        {t("editor.promos", { codes: data.usage.promos.join(", ") })}
                      </>
                    )}
                  </p>
                )}
              </EditorSection>

              <EditorSection title={t("editor.texts")}>
                <EditorTranslationTabs state={tabs} saveFirstHint={t("shared.saveFirstTranslate")}>
                  <TextField
                    key={`name-${locale}`}
                    control={form.control}
                    name={`translations.${locale}.name`}
                    label={tFields("name")}
                    lang={locale}
                    maxLength={191}
                    required={locale === SOURCE_LOCALE}
                  />
                  <SlugField
                    key={`slug-${locale}`}
                    control={form.control}
                    name={`translations.${locale}.slug`}
                    label={tFields("slug")}
                    description={t("editor.slugHint", { locale, slug: slugValue || "…" })}
                    required={locale === SOURCE_LOCALE}
                    locale={locale}
                    source={localeValues?.name ?? ""}
                    auto={autoSlug[locale]}
                    onManualEdit={() => setAutoSlug((current) => (current[locale] ? { ...current, [locale]: false } : current))}
                    savedSlug={data?.translations[locale].values.slug ?? ""}
                    check={(slug) => checkSlug({ kind: "category", locale, slug, excludeId: data?.id ?? null })}
                    prefix={`/${locale}/c/`}
                  />
                  <TextField
                    key={`metaTitle-${locale}`}
                    control={form.control}
                    name={`translations.${locale}.metaTitle`}
                    label={tFields("metaTitle")}
                    description={<SeoCounter value={pageTitleOf(locale, localeValues?.metaTitle || localeValues?.name)} max={SEO_TITLE_MAX} />}
                    lang={locale}
                    maxLength={191}
                  />
                  <TextareaField
                    key={`metaDescription-${locale}`}
                    control={form.control}
                    name={`translations.${locale}.metaDescription`}
                    label={tFields("metaDescription")}
                    description={<SeoCounter value={localeValues?.metaDescription} max={SEO_DESCRIPTION_MAX} />}
                    lang={locale}
                    rows={3}
                    maxLength={500}
                  />
                  <div className="space-y-1.5">
                    <p className="text-sm font-medium">{t("editor.seoPreview")}</p>
                    <SeoPreview
                      title={pageTitleOf(locale, localeValues?.metaTitle || localeValues?.name)}
                      description={localeValues?.metaDescription}
                      url={`${SITE_URL}/${locale}/c/${slugValue}`}
                      lang={locale}
                    />
                  </div>
                </EditorTranslationTabs>
              </EditorSection>
            </AdminForm>
            {/* Outside the <form>: the uploader's dialogs must not reach the form's submit handler. */}
            <EditorSection title={t("editor.image")} description={t("editor.imageHint")}>
              {data ? (
                <EntityImageField
                  key={data.id}
                  kind="category"
                  entityId={data.id}
                  url={data.imageUrl}
                  thumbUrl={data.thumbUrl}
                  save={(url) => setCategoryImageAction({ id: data.id, url })}
                  label={t("editor.image")}
                  savedMessage={t("editor.imageSaved")}
                  removedMessage={t("editor.imageRemoved")}
                  onChanged={onChanged}
                />
              ) : (
                <p className="text-sm text-muted-foreground">{t("editor.imageSaveFirst")}</p>
              )}
            </EditorSection>
          </div>
        )}
      </Drawer>
      {dialog}
    </>
  );
}
