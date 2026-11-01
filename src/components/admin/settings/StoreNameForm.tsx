"use client";

import { Store } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useWatch } from "react-hook-form";
import { saveStoreNameAction } from "@/actions/admin/settings";
import { EditorTranslationTabs } from "@/components/admin/catalog/EditorTranslationTabs";
import { baselineFrom } from "@/components/admin/catalog/translation-state";
import { useEntityTranslations } from "@/components/admin/catalog/use-entity-translations";
import { AdminForm, useAdminForm } from "@/components/admin/form/AdminForm";
import { TextField } from "@/components/admin/form/fields";
import { FormActions } from "@/components/admin/form/FormActions";
import { SettingsSection } from "@/components/admin/settings/SettingsSection";
import { DEFAULT_LOCALE, LOCALE_CODES, getLocaleConfig } from "@/config/site";
import { useRouter } from "@/i18n/navigation";
import type { StoreProfileEditorData } from "@/lib/admin/store-profile";
import { STORE_NAME_MAX, cleanStoreName, storeNameFormSchema, type StoreNameFormInput } from "@/lib/validation/settings";

/** Form values from the editor state ("" where a locale has no row). */
function valuesOf(editor: StoreProfileEditorData): StoreNameFormInput {
  return {
    translations: Object.fromEntries(LOCALE_CODES.map((code) => [code, { storeName: editor.translations[code].values.storeName }])) as StoreNameFormInput["translations"],
  };
}

/**
 * Store name per language (admin Settings → Store name): translation tabs with live
 * status dots, "Translate from English" / "Translate N missing" and "Mark reviewed"
 * (once the English name is saved), and a line that says which name a language
 * without its own one shows. Saving applies the Phase 6 rule (changed languages are
 * reviewed, unchanged ones keep their flag) and refreshes the storefront at once.
 */
export function StoreNameForm({ initial }: { initial: StoreProfileEditorData }) {
  const t = useTranslations("admin.settings.storeName");
  const router = useRouter();
  const [editor, setEditor] = useState<StoreProfileEditorData>(initial);
  const form = useAdminForm(storeNameFormSchema, { defaultValues: valuesOf(initial) });
  const baseline = useMemo(() => baselineFrom(editor.translations), [editor]);
  const state = useEntityTranslations({ type: "store", entityId: editor.id, form, initialBaseline: baseline, onServerChange: () => router.refresh() });
  const { locale } = state;
  const [current, english] = useWatch({ control: form.control, name: [`translations.${locale}.storeName`, `translations.${DEFAULT_LOCALE}.storeName`] });
  const englishName = cleanStoreName(english ?? "");
  const showsFallback = locale !== DEFAULT_LOCALE && cleanStoreName(current ?? "") === "" && englishName !== "";

  return (
    <AdminForm
      form={form}
      aria-label={t("title")}
      resetOnSuccess={false}
      successMessage={t("saved")}
      onSubmit={async (values) => {
        const result = await saveStoreNameAction(values);
        if (result.ok) {
          setEditor(result.editor);
          form.reset(valuesOf(result.editor));
          // The admin sidebar and page titles use the store name too.
          router.refresh();
        }
        return result;
      }}
    >
      <SettingsSection id="settings-store-name" anchor="store-name" icon={Store} title={t("title")} description={t("description")}>
        <EditorTranslationTabs state={state} saveFirstHint={t("saveFirst")}>
          <TextField
            key={`storeName-${locale}`}
            control={form.control}
            name={`translations.${locale}.storeName`}
            label={t("label")}
            description={t("hint")}
            lang={locale}
            maxLength={STORE_NAME_MAX}
            showCount
            required={locale === DEFAULT_LOCALE}
            autoComplete="off"
          />
          {showsFallback && (
            <p className="text-sm text-muted-foreground wrap-break-word" aria-live="polite">
              {t.rich("fallback", {
                language: getLocaleConfig(locale).nativeName,
                name: englishName,
                strong: (chunks) => (
                  <strong lang={DEFAULT_LOCALE} className="font-semibold text-foreground">
                    {chunks}
                  </strong>
                ),
              })}
            </p>
          )}
        </EditorTranslationTabs>
        <FormActions sticky={false} />
      </SettingsSection>
    </AdminForm>
  );
}
