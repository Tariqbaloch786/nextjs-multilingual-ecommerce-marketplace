"use client";

import { TriangleAlert, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useState } from "react";
import { useWatch } from "react-hook-form";
import { checkBrandSlugAction, loadBrandEditor, saveBrandAction, setBrandLogoAction } from "@/actions/admin/catalog";
import { EditorFooter, EditorLoadState, EditorSection, useEditorCloseGuard, type EditorLoad } from "@/components/admin/catalog/editor-chrome";
import { EditorTranslationTabs } from "@/components/admin/catalog/EditorTranslationTabs";
import { EntityImageField } from "@/components/admin/catalog/EntityImageField";
import { brandFormSchema, emptyTranslations, translationValuesOf, type BrandFormOutput, type BrandFormValues } from "@/components/admin/catalog/schemas";
import { SlugField } from "@/components/admin/catalog/SlugField";
import { baselineFrom, emptyBaseline } from "@/components/admin/catalog/translation-state";
import { useEntityTranslations } from "@/components/admin/catalog/use-entity-translations";
import { AdminForm, useAdminForm, type AdminSubmitResult } from "@/components/admin/form/AdminForm";
import { TextareaField, TextField } from "@/components/admin/form/fields";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { Drawer } from "@/components/admin/ui/Modal";
import type { BrandEditorData } from "@/lib/admin/catalog";
import { SOURCE_LOCALE } from "@/lib/admin/translatable";

export type BrandEditorTarget = { kind: "edit"; id: number } | { kind: "new" };

const EMPTY_BASELINE = emptyBaseline("brand");

function defaultsOf(data: BrandEditorData | null): BrandFormValues {
  return data ? { slug: data.slug, translations: translationValuesOf(data.translations) } : { slug: "", translations: emptyTranslations("brand") };
}

/**
 * Brand editor (drawer): global slug (auto from the English name until edited, live
 * availability), logo (saved brands), translation tabs with the name (a proper noun:
 * "Translate from English" copies it, per F3) and the description.
 */
export function BrandEditorDrawer({
  target,
  onClose,
  onSaved,
  onDelete,
  onChanged,
}: {
  target: BrandEditorTarget;
  onClose: () => void;
  onSaved: (id: number, created: boolean) => void;
  onDelete: (brand: { id: number; name: string; products: number }) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("admin.brands");
  const tShared = useTranslations("admin.categories.shared");
  const tFields = useTranslations("admin.translations.fields");
  const notify = useAdminToast();
  const formId = useId();
  const editId = target.kind === "edit" ? target.id : null;

  const [load, setLoad] = useState<EditorLoad<BrandEditorData | null>>(editId === null ? { status: "ready", data: null } : { status: "loading" });
  const [reloadToken, setReloadToken] = useState(0);
  const data = load.status === "ready" ? load.data : null;
  const form = useAdminForm(brandFormSchema, { defaultValues: defaultsOf(null) });
  const [autoSlug, setAutoSlug] = useState(true);
  const baseline = useMemo(() => (data ? baselineFrom(data.translations) : EMPTY_BASELINE), [data]);

  useEffect(() => {
    if (editId === null) {
      setLoad({ status: "ready", data: null });
      form.reset(defaultsOf(null));
      setAutoSlug(true);
      return;
    }
    let cancelled = false;
    setLoad({ status: "loading" });
    void loadBrandEditor({ id: editId }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setLoad({ status: "error", notFound: result.error === "not_found" });
        if (result.error !== "not_found") notify.actionError(result.error);
        return;
      }
      form.reset(defaultsOf(result.data));
      setAutoSlug(result.data.slug === "");
      setLoad({ status: "ready", data: result.data });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId, reloadToken]);

  const tabs = useEntityTranslations({ type: "brand", entityId: data?.id ?? null, form, initialBaseline: baseline, onServerChange: onChanged });
  const { requestClose, dialog, isDirty, isSubmitting } = useEditorCloseGuard(form.control, onClose);
  const locale = tabs.locale;
  const englishName = useWatch({ control: form.control, name: `translations.${SOURCE_LOCALE}.name` }) ?? "";
  const slug = useWatch({ control: form.control, name: "slug" }) ?? "";

  async function submit(values: BrandFormOutput): Promise<AdminSubmitResult> {
    const result = await saveBrandAction({ id: data?.id ?? null, values });
    if (!result.ok) return { ok: false, error: result.error, fieldErrors: result.fieldErrors };
    notify.success(result.created ? t("editor.created") : t("editor.saved"));
    onSaved(result.id, result.created);
    if (!result.created) setReloadToken((n) => n + 1);
    return { ok: true };
  }

  const title = target.kind === "new" ? t("editor.newTitle") : t("editor.editTitle");
  const ready = load.status === "ready";
  const savedName = data?.translations[SOURCE_LOCALE].values.name ?? "";

  return (
    <>
      <Drawer
        open
        size="lg"
        onClose={() => void requestClose()}
        dismissible={!isSubmitting}
        title={
          <span className="flex min-w-0 flex-col">
            <span>{title}</span>
            {savedName && (
              <span lang={SOURCE_LOCALE} className="truncate text-sm font-normal text-muted-foreground">
                {savedName}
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
                  <Button variant="dangerGhost" icon={Trash2} disabled={isSubmitting} onClick={() => onDelete({ id: data.id, name: savedName || data.slug, products: data.usage.products })}>
                    {t("actions.delete")}
                  </Button>
                ) : undefined
              }
            />
          ) : undefined
        }
      >
        <EditorLoadState load={load} loadingText={t("editor.loading")} failedText={t("editor.loadFailed")} notFoundText={t("editor.notFound")} onRetry={() => setReloadToken((n) => n + 1)} />
        {ready && (
          <div className="space-y-5">
            <AdminForm form={form} id={formId} onSubmit={submit} aria-label={title}>
              <EditorSection title={t("editor.texts")}>
                <EditorTranslationTabs state={tabs} saveFirstHint={tShared("saveFirstTranslate")}>
                  <TextField
                    key={`name-${locale}`}
                    control={form.control}
                    name={`translations.${locale}.name`}
                    label={tFields("name")}
                    description={locale === SOURCE_LOCALE ? undefined : t("editor.nameHint")}
                    placeholder={locale === SOURCE_LOCALE ? undefined : englishName}
                    lang={locale}
                    maxLength={191}
                    required={locale === SOURCE_LOCALE}
                  />
                  <TextareaField
                    key={`description-${locale}`}
                    control={form.control}
                    name={`translations.${locale}.description`}
                    label={tFields("description")}
                    lang={locale}
                    rows={5}
                    maxLength={16000}
                  />
                </EditorTranslationTabs>
              </EditorSection>
              <EditorSection title={t("editor.slug")}>
                <SlugField
                  control={form.control}
                  name="slug"
                  label={t("editor.slug")}
                  description={t("editor.slugHint", { slug: slug || "…" })}
                  required
                  locale={SOURCE_LOCALE}
                  source={englishName}
                  auto={autoSlug}
                  onManualEdit={() => setAutoSlug(false)}
                  savedSlug={data?.slug ?? ""}
                  check={(value) => checkBrandSlugAction({ slug: value, excludeId: data?.id ?? null })}
                  prefix="/brand/"
                />
                {data && slug !== data.slug && slug !== "" && (
                  <p className="flex items-start gap-2 text-xs text-amber-800">
                    <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                    <span>{t("editor.slugChanged")}</span>
                  </p>
                )}
                {data && <p className="text-xs text-muted-foreground">{t("editor.usage", { count: data.usage.products })}</p>}
              </EditorSection>
            </AdminForm>
            <EditorSection title={t("editor.logo")} description={t("editor.logoHint")}>
              {data ? (
                <EntityImageField
                  key={data.id}
                  kind="brand"
                  entityId={data.id}
                  url={data.logoUrl}
                  thumbUrl={data.thumbUrl}
                  save={(url) => setBrandLogoAction({ id: data.id, url })}
                  label={t("editor.logo")}
                  savedMessage={t("editor.logoSaved")}
                  removedMessage={t("editor.logoRemoved")}
                  onChanged={onChanged}
                />
              ) : (
                <p className="text-sm text-muted-foreground">{t("editor.logoSaveFirst")}</p>
              )}
            </EditorSection>
          </div>
        )}
      </Drawer>
      {dialog}
    </>
  );
}
