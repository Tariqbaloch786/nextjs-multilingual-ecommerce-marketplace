"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useMemo } from "react";
import { useWatch } from "react-hook-form";
import { saveAttributeValueAction } from "@/actions/admin/catalog";
import { EditorFooter, useEditorCloseGuard } from "@/components/admin/catalog/editor-chrome";
import { EditorTranslationTabs } from "@/components/admin/catalog/EditorTranslationTabs";
import { attributeValueFormSchema, emptyTranslations, translationValuesOf, type AttributeValueFormOutput, type AttributeValueFormValues } from "@/components/admin/catalog/schemas";
import { baselineFrom, emptyBaseline } from "@/components/admin/catalog/translation-state";
import { useEntityTranslations } from "@/components/admin/catalog/use-entity-translations";
import { AdminForm, useAdminForm, type AdminSubmitResult } from "@/components/admin/form/AdminForm";
import { ColorField, TextField } from "@/components/admin/form/fields";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Modal } from "@/components/admin/ui/Modal";
import { isLocaleCode, type LocaleCode } from "@/config/site";
import type { AttributeValueRow } from "@/lib/admin/catalog";
import { SOURCE_LOCALE } from "@/lib/admin/translatable";

const EMPTY_BASELINE = emptyBaseline("attributeValue");

function defaultsOf(value: AttributeValueRow | null, isColor: boolean): AttributeValueFormValues {
  if (!value) return { key: "", colorHex: isColor ? "#000000" : null, translations: emptyTranslations("attributeValue") };
  return { key: value.key, colorHex: value.colorHex, translations: translationValuesOf(value.translations) };
}

/**
 * Create / edit one attribute value (modal over the attribute drawer): key (create
 * only), swatch colour for colour attributes, and the label in every language. After
 * creating, the modal switches to the new value so it can be translated right away.
 */
export function AttributeValueModal({
  attribute,
  value,
  onClose,
  onSaved,
  onServerChange,
}: {
  attribute: { id: number; isColor: boolean };
  /** null = new value. */
  value: AttributeValueRow | null;
  onClose: () => void;
  /** The attribute's refreshed value list and the saved value's id. */
  onSaved: (values: AttributeValueRow[], id: number, created: boolean) => void;
  onServerChange: () => void;
}) {
  const t = useTranslations("admin.attributes.values");
  const tShared = useTranslations("admin.categories.shared");
  const tFields = useTranslations("admin.translations.fields");
  const adminLocale = useLocale();
  const notify = useAdminToast();
  const formId = useId();
  const schema = useMemo(() => attributeValueFormSchema(attribute.isColor), [attribute.isColor]);
  const form = useAdminForm(schema, { defaultValues: defaultsOf(value, attribute.isColor) });
  const baseline = useMemo(() => (value ? baselineFrom(value.translations) : EMPTY_BASELINE), [value]);
  const tabs = useEntityTranslations({
    type: "attributeValue",
    entityId: value?.id ?? null,
    form,
    initialBaseline: baseline,
    onServerChange,
  });
  const { requestClose, dialog, isDirty, isSubmitting } = useEditorCloseGuard(form.control, onClose);
  const locale = tabs.locale;
  const englishLabel = useWatch({ control: form.control, name: `translations.${SOURCE_LOCALE}.value` }) ?? "";

  async function submit(values: AttributeValueFormOutput): Promise<AdminSubmitResult> {
    const result = await saveAttributeValueAction({
      attributeId: attribute.id,
      id: value?.id ?? null,
      locale: isLocaleCode(adminLocale) ? adminLocale : SOURCE_LOCALE,
      values,
    });
    if (!result.ok) return { ok: false, error: result.error, fieldErrors: result.fieldErrors };
    notify.success(result.created ? t("created") : t("saved"));
    const saved = result.values.find((row) => row.id === result.id);
    if (saved) form.reset(defaultsOf(saved, attribute.isColor));
    onSaved(result.values, result.id, result.created);
    return { ok: true };
  }

  const title = value ? t("editTitle", { name: value.label }) : t("newTitle");
  const localeCode: LocaleCode = locale;

  return (
    <>
      <Modal
        open
        size="lg"
        onClose={() => void requestClose()}
        dismissible={!isSubmitting}
        title={title}
        footer={<EditorFooter formId={formId} isDirty={isDirty} isSubmitting={isSubmitting} onCancel={() => void requestClose()} />}
      >
        <AdminForm form={form} id={formId} onSubmit={submit} aria-label={title}>
          <TextField
            control={form.control}
            name="key"
            label={t("key")}
            description={t("keyHint")}
            required
            disabled={value !== null}
            maxLength={64}
            dir="ltr"
            autoComplete="off"
            normalize={(text) => text.toLowerCase().replace(/\s+/g, "-")}
          />
          {attribute.isColor && <ColorField control={form.control} name="colorHex" label={t("colorHex")} description={t("colorHint")} required />}
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("texts")}</p>
            <EditorTranslationTabs state={tabs} saveFirstHint={tShared("saveFirstTranslate")}>
              <TextField
                key={`value-${localeCode}`}
                control={form.control}
                name={`translations.${localeCode}.value`}
                label={tFields("value")}
                placeholder={localeCode === SOURCE_LOCALE ? undefined : englishLabel}
                lang={localeCode}
                maxLength={191}
                required={localeCode === SOURCE_LOCALE}
              />
            </EditorTranslationTabs>
          </div>
        </AdminForm>
      </Modal>
      {dialog}
    </>
  );
}
