"use client";

import { Languages } from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, type ReactNode } from "react";
import { useWatch } from "react-hook-form";
import { saveLocaleCurrenciesAction } from "@/actions/admin/currencies";
import { AdminForm, useAdminForm } from "@/components/admin/form/AdminForm";
import { SelectField } from "@/components/admin/form/fields";
import { FormActions } from "@/components/admin/form/FormActions";
import { SAMPLE_PRICE_USD, currencyName, deliveryIn } from "@/components/admin/settings/currency-ui";
import { SettingsSection } from "@/components/admin/settings/SettingsSection";
import { LOCALES, type LocaleCode } from "@/config/site";
import type { CurrencySettingsData } from "@/lib/admin/currencies";
import { BASE_DISPLAY_CURRENCY, displayCurrency, formatMoney, fromUsd } from "@/lib/money";
import { localeCurrencyFormSchema } from "@/lib/validation/settings";

/**
 * Language currencies: one select per storefront locale (flag + native name) with a
 * live preview of a sample price and the delivery pricing in that language and
 * currency, formatted exactly as the storefront will (formatMoney, the locale's
 * digits and the currency's symbol position).
 */
export function LocaleCurrencyForm({ data, onSaved }: { data: CurrencySettingsData; onSaved: (data: CurrencySettingsData) => void }) {
  const t = useTranslations("admin.settings.mapping");
  const tPreview = useTranslations("admin.settings.currencies.preview");
  const adminLocale = useLocale();
  const form = useAdminForm(localeCurrencyFormSchema, { defaultValues: { mapping: data.mapping } });
  const { control, formState, reset } = form;
  const mapping = useWatch({ control, name: "mapping" });
  const options = useMemo(
    () =>
      data.currencies.map((row) => {
        const name = currencyName(row.code, adminLocale);
        return { value: row.code, label: name ? `${row.code} · ${name}` : row.code };
      }),
    [data.currencies, adminLocale],
  );

  // Follow a mapping saved elsewhere (another tab, a refresh) while nothing is edited here.
  const dirty = formState.isDirty;
  useEffect(() => {
    if (!dirty) reset({ mapping: data.mapping });
  }, [data.mapping, dirty, reset]);

  const usd = formatMoney(SAMPLE_PRICE_USD, BASE_DISPLAY_CURRENCY, adminLocale);

  function preview(locale: LocaleCode, code: string | undefined): ReactNode {
    const row = data.currencies.find((entry) => entry.code === code);
    if (!row) return null;
    const currency = displayCurrency(row.code, row.rate, row.symbolPosition);
    const delivery = deliveryIn(currency, row, data.base);
    const money = (value: number) => formatMoney(value, currency, locale);
    const amount = (chunks: ReactNode) => (
      <span lang={locale} className="font-semibold whitespace-nowrap text-foreground">
        {chunks}
      </span>
    );
    return (
      <div className="space-y-0.5 text-xs text-muted-foreground" aria-live="polite">
        <p>{tPreview.rich("price", { usd, price: money(fromUsd(SAMPLE_PRICE_USD, currency)), amount })}</p>
        <p>
          {delivery.deliveryFee === 0 || delivery.freeDeliveryThreshold === 0
            ? tPreview("deliveryFree")
            : tPreview.rich("delivery", { fee: money(delivery.deliveryFee), threshold: money(delivery.freeDeliveryThreshold), amount })}
        </p>
      </div>
    );
  }

  return (
    <AdminForm
      form={form}
      aria-label={t("formLabel")}
      resetOnSuccess={false}
      successMessage={t("saved")}
      onSubmit={async (values) => {
        const result = await saveLocaleCurrenciesAction(values);
        if (result.ok) {
          reset({ mapping: result.data.mapping });
          onSaved(result.data);
        }
        return result;
      }}
    >
      <SettingsSection id="settings-locale-currencies" anchor="locale-currencies" icon={Languages} title={t("title")} description={t("description")}>
        <div className="grid gap-4 sm:grid-cols-2">
          {LOCALES.map((entry) => (
            <div key={entry.code} className="min-w-0 space-y-2 rounded-sm border border-border p-3">
              <SelectField
                control={control}
                name={`mapping.${entry.code}`}
                label={
                  <span className="flex min-w-0 items-center gap-2">
                    <Image src={entry.flag} alt="" width={20} height={15} className="shrink-0 rounded-xs" />
                    <span lang={entry.code} className="min-w-0 truncate">
                      {entry.nativeName}
                    </span>
                  </span>
                }
                options={options}
                required
              />
              {preview(entry.code, mapping?.[entry.code])}
            </div>
          ))}
        </div>
        <FormActions sticky={false} />
      </SettingsSection>
    </AdminForm>
  );
}
