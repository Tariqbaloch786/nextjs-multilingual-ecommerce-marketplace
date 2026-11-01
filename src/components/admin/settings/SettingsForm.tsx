"use client";

import { Bell, Package, RotateCcw, Truck } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useWatch } from "react-hook-form";
import { saveStoreSettingsAction } from "@/actions/admin/settings";
import { AdminForm, useAdminForm } from "@/components/admin/form/AdminForm";
import { NumberField, SwitchField } from "@/components/admin/form/fields";
import { FormActions } from "@/components/admin/form/FormActions";
import { SettingsSection } from "@/components/admin/settings/SettingsSection";
import { Button } from "@/components/admin/ui/Button";
import { useRouter } from "@/i18n/navigation";
import { BASE_DISPLAY_CURRENCY, formatMoney } from "@/lib/money";
import { storeSettingsSchema, type StoreSettings } from "@/lib/validation/settings";

interface Props {
  /** Current values from the database. */
  initial: StoreSettings;
  defaults: StoreSettings;
}

/**
 * Admin Settings form: delivery fee, free-delivery threshold (both in the base
 * currency, USD — other currencies convert them unless the Currencies section
 * overrides them), low-stock threshold and the status-email switch, with a live
 * summary of what shoppers pay. Validation = storeSettingsSchema on both sides.
 */
export function SettingsForm({ initial, defaults }: Props) {
  const t = useTranslations("admin.settings");
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const form = useAdminForm(storeSettingsSchema, { defaultValues: initial });
  const base = BASE_DISPLAY_CURRENCY;
  const money = (value: number) => formatMoney(value, base, locale);
  const [fee, threshold] = useWatch({ control: form.control, name: ["deliveryFee", "freeDeliveryThreshold"] });
  const valid = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
  const summary =
    valid(fee) && valid(threshold)
      ? fee === 0 || threshold === 0
        ? t("delivery.summaryFree")
        : t("delivery.summaryPaid", { fee: money(fee), threshold: money(threshold) })
      : null;

  function resetToDefaults() {
    form.reset({ ...defaults }, { keepDefaultValues: true });
  }

  return (
    <AdminForm
      form={form}
      aria-label={t("formLabel")}
      resetOnSuccess={false}
      successMessage={t("saved")}
      onSubmit={async (values) => {
        const result = await saveStoreSettingsAction(values);
        if (result.ok) {
          form.reset(result.settings);
          router.refresh();
        }
        return result;
      }}
    >
      <SettingsSection
        id="settings-delivery"
        anchor="delivery"
        icon={Truck}
        title={t("delivery.title")}
        description={
          <>
            <p>{t("delivery.description")}</p>
            <p className="mt-1">{t("delivery.baseCurrencyHint", { currency: base.code })}</p>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField control={form.control} name="deliveryFee" label={t("delivery.fee")} description={t("delivery.feeHint")} required decimals={2} fixedDecimals suffix={base.code} />
          <NumberField
            control={form.control}
            name="freeDeliveryThreshold"
            label={t("delivery.threshold")}
            description={t("delivery.thresholdHint")}
            required
            decimals={2}
            fixedDecimals
            suffix={base.code}
          />
        </div>
        {summary && (
          <p className="rounded-sm border border-brand-100 bg-brand-50 px-3 py-2 text-sm text-brand-900" aria-live="polite">
            <span className="sr-only">{t("delivery.summaryLabel")}: </span>
            {summary}
          </p>
        )}
      </SettingsSection>

      <SettingsSection id="settings-inventory" icon={Package} title={t("inventory.title")}>
        <div className="max-w-xs">
          <NumberField control={form.control} name="lowStockThreshold" label={t("inventory.lowStock")} description={t("inventory.lowStockHint")} required decimals={0} suffix={t("inventory.units")} />
        </div>
      </SettingsSection>

      <SettingsSection id="settings-notifications" icon={Bell} title={t("notifications.title")}>
        <SwitchField control={form.control} name="statusEmails" label={t("notifications.statusEmails")} description={t("notifications.statusEmailsHint")} />
      </SettingsSection>

      <p id="settings-defaults" className="text-xs text-muted-foreground">
        {t("resetDefaultsHint", { fee: money(defaults.deliveryFee), threshold: money(defaults.freeDeliveryThreshold), lowStock: format.number(defaults.lowStockThreshold) })}
      </p>
      <FormActions
        extra={
          <Button size="sm" variant="ghost" icon={RotateCcw} onClick={resetToDefaults} aria-describedby="settings-defaults">
            {t("resetDefaults")}
          </Button>
        }
      />
    </AdminForm>
  );
}
