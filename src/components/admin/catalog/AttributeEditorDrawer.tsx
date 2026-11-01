"use client";

import { Lock, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useMemo, useState } from "react";
import { useWatch } from "react-hook-form";
import { loadAttributeEditor, saveAttributeAction } from "@/actions/admin/catalog";
import { AttributeValuesEditor } from "@/components/admin/catalog/AttributeValuesEditor";
import { EditorFooter, EditorLoadState, EditorSection, useEditorCloseGuard, type EditorLoad } from "@/components/admin/catalog/editor-chrome";
import { EditorTranslationTabs } from "@/components/admin/catalog/EditorTranslationTabs";
import { ATTRIBUTE_TYPES, attributeFormSchema, emptyTranslations, translationValuesOf, type AttributeFormOutput, type AttributeFormValues } from "@/components/admin/catalog/schemas";
import { baselineFrom, emptyBaseline } from "@/components/admin/catalog/translation-state";
import { useEntityTranslations } from "@/components/admin/catalog/use-entity-translations";
import { AdminForm, useAdminForm, type AdminSubmitResult } from "@/components/admin/form/AdminForm";
import { NumberField, SelectField, SwitchField, TextField } from "@/components/admin/form/fields";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { Drawer } from "@/components/admin/ui/Modal";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import { isLocaleCode } from "@/config/site";
import type { AttributeEditorData } from "@/lib/admin/catalog";
import { SOURCE_LOCALE } from "@/lib/admin/translatable";

export type AttributeEditorTarget = { kind: "edit"; id: number } | { kind: "new" };

const EMPTY_BASELINE = emptyBaseline("attribute");

function defaultsOf(data: AttributeEditorData | null, nextSortOrder: number): AttributeFormValues {
  if (!data) return { key: "", type: "select", filterable: false, sortOrder: nextSortOrder, translations: emptyTranslations("attribute") };
  return { key: data.key, type: data.type, filterable: data.filterable, sortOrder: data.sortOrder, translations: translationValuesOf(data.translations) };
}

/**
 * Attribute editor (drawer): key (create only — code and filter links depend on it),
 * type (fixed for system attributes), filterable, sort order and the name in every
 * language; below the form the values list (saved attributes) with its own editor.
 */
export function AttributeEditorDrawer({
  target,
  nextSortOrder,
  onClose,
  onSaved,
  onDelete,
  onChanged,
}: {
  target: AttributeEditorTarget;
  /** Default sort order of a new attribute (after the last one). */
  nextSortOrder: number;
  onClose: () => void;
  onSaved: (id: number, created: boolean) => void;
  onDelete: (attribute: { id: number; name: string; system: boolean; productAttributes: number; variants: number }) => void;
  onChanged: () => void;
}) {
  const t = useTranslations("admin.attributes");
  const tShared = useTranslations("admin.categories.shared");
  const tFields = useTranslations("admin.translations.fields");
  const adminLocale = useLocale();
  const locale = isLocaleCode(adminLocale) ? adminLocale : SOURCE_LOCALE;
  const notify = useAdminToast();
  const formId = useId();
  const editId = target.kind === "edit" ? target.id : null;

  const [load, setLoad] = useState<EditorLoad<AttributeEditorData | null>>(editId === null ? { status: "ready", data: null } : { status: "loading" });
  const [reloadToken, setReloadToken] = useState(0);
  const data = load.status === "ready" ? load.data : null;
  const form = useAdminForm(attributeFormSchema, { defaultValues: defaultsOf(null, nextSortOrder) });
  const baseline = useMemo(() => (data ? baselineFrom(data.translations) : EMPTY_BASELINE), [data]);

  useEffect(() => {
    if (editId === null) {
      setLoad({ status: "ready", data: null });
      form.reset(defaultsOf(null, nextSortOrder));
      return;
    }
    let cancelled = false;
    setLoad({ status: "loading" });
    void loadAttributeEditor({ id: editId, locale }).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setLoad({ status: "error", notFound: result.error === "not_found" });
        if (result.error !== "not_found") notify.actionError(result.error);
        return;
      }
      form.reset(defaultsOf(result.data, nextSortOrder));
      setLoad({ status: "ready", data: result.data });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editId, reloadToken]);

  const tabs = useEntityTranslations({ type: "attribute", entityId: data?.id ?? null, form, initialBaseline: baseline, onServerChange: onChanged });
  const { requestClose, dialog, isDirty, isSubmitting } = useEditorCloseGuard(form.control, onClose);
  const tabLocale = tabs.locale;
  const englishName = useWatch({ control: form.control, name: `translations.${SOURCE_LOCALE}.name` }) ?? "";
  const type = useWatch({ control: form.control, name: "type" });

  async function submit(values: AttributeFormOutput): Promise<AdminSubmitResult> {
    const result = await saveAttributeAction({ id: data?.id ?? null, values });
    if (!result.ok) return { ok: false, error: result.error, fieldErrors: result.fieldErrors };
    notify.success(result.created ? t("editor.created") : t("editor.saved"));
    onSaved(result.id, result.created);
    if (!result.created) setReloadToken((n) => n + 1);
    return { ok: true };
  }

  const title = target.kind === "new" ? t("editor.newTitle") : t("editor.editTitle");
  const ready = load.status === "ready";
  const savedName = data?.translations[SOURCE_LOCALE].values.name ?? "";
  const typeOptions = ATTRIBUTE_TYPES.map((value) => ({ value, label: t(`types.${value}`) }));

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
            {data && (
              <span className="flex min-w-0 items-center gap-2 text-sm font-normal text-muted-foreground">
                <span lang={SOURCE_LOCALE} className="truncate">
                  {savedName || data.key}
                </span>
                <code dir="ltr" className="text-xs">
                  {data.key}
                </code>
                {data.system && (
                  <StatusBadge tone="brand" dot={false}>
                    {t("system")}
                  </StatusBadge>
                )}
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
                data && !data.system ? (
                  <Button
                    variant="dangerGhost"
                    icon={Trash2}
                    disabled={isSubmitting}
                    onClick={() => onDelete({ id: data.id, name: savedName || data.key, system: data.system, productAttributes: data.usage.productAttributes, variants: data.usage.variants })}
                  >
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
              {data?.system && (
                <p role="note" className="flex items-start gap-2 rounded-sm border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-900">
                  <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <span>{t("systemHint")}</span>
                </p>
              )}
              <EditorSection title={t("editor.general")}>
                <TextField
                  control={form.control}
                  name="key"
                  label={t("editor.key")}
                  description={data ? t("editor.keyLocked") : t("editor.keyHint")}
                  required
                  disabled={data !== null}
                  maxLength={64}
                  dir="ltr"
                  autoComplete="off"
                  normalize={(text) => text.toLowerCase().replace(/\s+/g, "-")}
                />
                <SelectField
                  control={form.control}
                  name="type"
                  label={t("editor.type")}
                  description={t(`typeHints.${type ?? "select"}`)}
                  options={typeOptions}
                  disabled={data?.system ?? false}
                  required
                />
                <SwitchField control={form.control} name="filterable" label={t("editor.filterable")} description={t("editor.filterableHint")} />
                <NumberField control={form.control} name="sortOrder" label={t("editor.sortOrder")} description={t("editor.sortOrderHint")} decimals={0} required />
                {data && <p className="text-xs text-muted-foreground">{t("editor.usage", { products: data.usage.products, variants: data.usage.variants })}</p>}
              </EditorSection>
              <EditorSection title={t("editor.texts")}>
                <EditorTranslationTabs state={tabs} saveFirstHint={tShared("saveFirstTranslate")}>
                  <TextField
                    key={`name-${tabLocale}`}
                    control={form.control}
                    name={`translations.${tabLocale}.name`}
                    label={tFields("name")}
                    placeholder={tabLocale === SOURCE_LOCALE ? undefined : englishName}
                    lang={tabLocale}
                    maxLength={191}
                    required={tabLocale === SOURCE_LOCALE}
                  />
                </EditorTranslationTabs>
              </EditorSection>
            </AdminForm>
            {/* Outside the <form>: the value modal has its own form. */}
            <EditorSection title={t("values.title")}>
              {data ? (
                <AttributeValuesEditor key={`${data.id}:${reloadToken}`} attribute={{ id: data.id, name: savedName || data.key, isColor: data.type === "color" }} values={data.values} onChanged={onChanged} />
              ) : (
                <p className="text-sm text-muted-foreground">{t("values.saveFirst")}</p>
              )}
            </EditorSection>
          </div>
        )}
      </Drawer>
      {dialog}
    </>
  );
}
