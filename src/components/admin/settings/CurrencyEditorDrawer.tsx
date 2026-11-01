"use client";

import { Eye, Info, Trash2 } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, type ReactNode } from "react";
import { useWatch, type DefaultValues } from "react-hook-form";
import { saveCurrencyAction } from "@/actions/admin/currencies";
import { AdminForm, useAdminForm } from "@/components/admin/form/AdminForm";
import { NumberField, SelectField, TextField } from "@/components/admin/form/fields";
import { FormActions } from "@/components/admin/form/FormActions";
import { SAMPLE_PRICE_USD, currencyName, currencyOf, deliveryIn } from "@/components/admin/settings/currency-ui";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { Drawer } from "@/components/admin/ui/Modal";
import { DEFAULT_CURRENCY, DEFAULT_LOCALE, getLocaleConfig, isLocaleCode, type LocaleCode } from "@/config/site";
import type { CurrencySettingsData } from "@/lib/admin/currencies";
import { BASE_DISPLAY_CURRENCY, currencyFractionDigits, displayCurrency, formatMoney, fromUsd, type DisplayCurrency } from "@/lib/money";
import { CURRENCY_RATE_DECIMALS, CURRENCY_SYMBOL_POSITIONS, currencyFormSchema, isKnownCurrencyCode, type CurrencyFormInput } from "@/lib/validation/settings";

export interface CurrencyEditorDrawerProps {
  data: CurrencySettingsData;
  /** The currency being edited, or null to add one. */
  code: string | null;
  onClose: () => void;
  /** Saved: the fresh settings data (the parent replaces its copy and closes the drawer). */
  onSaved: (data: CurrencySettingsData) => void;
  /** Delete requested from the drawer (the parent confirms and runs it). */
  onDelete: (code: string) => void;
}

/** Locale-formatted number for the overrides' placeholders, in the same Latin-digit style NumberField shows. */
function usePlainAmount(): (amount: number, digits: number) => string {
  const format = useFormatter();
  return (amount, digits) => format.number(amount, { useGrouping: false, numberingSystem: "latn", minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/**
 * Add / edit drawer of one display currency: ISO code (fixed once created), symbol
 * position, rate per 1 USD, optional delivery fee / free-delivery threshold in the
 * currency (empty = the USD store setting converted at the rate, shown as the
 * placeholder), and a live preview with formatMoney in every language mapped to it
 * (or the admin's own language while none is). USD is the base: rate 1, no overrides.
 */
export function CurrencyEditorDrawer({ data, code, onClose, onSaved, onDelete }: CurrencyEditorDrawerProps) {
  const t = useTranslations("admin.settings.currencies");
  const tForm = useTranslations("admin.form");
  const tCommon = useTranslations("admin.common");
  const adminLocale = useLocale();
  const notify = useAdminToast();
  const plain = usePlainAmount();
  const { confirm, dialog } = useConfirm();
  const row = code === null ? null : (data.currencies.find((entry) => entry.code === code) ?? null);
  const isBase = row?.isBase ?? false;
  const defaults: DefaultValues<CurrencyFormInput> = row
    ? { code: row.code, symbolPosition: row.symbolPosition, rate: row.rate, deliveryFee: row.deliveryFee, freeDeliveryThreshold: row.freeDeliveryThreshold }
    : // The rate stays empty until typed (the schema reports "required").
      { code: "", symbolPosition: "auto", deliveryFee: null, freeDeliveryThreshold: null };
  const form = useAdminForm(currencyFormSchema, { defaultValues: defaults });
  const { control, formState } = form;
  const [typedCode, symbolPosition, rate, fee, threshold] = useWatch({ control, name: ["code", "symbolPosition", "rate", "deliveryFee", "freeDeliveryThreshold"] });
  const upperCode = (typedCode ?? "").trim().toUpperCase();
  const validCode = isKnownCurrencyCode(upperCode);
  const typingBase = upperCode === DEFAULT_CURRENCY;
  const digits = validCode ? currencyFractionDigits(upperCode) : 2;
  const currency = validCode ? currencyOf(upperCode, typingBase ? 1 : rate, symbolPosition) : null;
  const amountOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);
  const delivery = currency ? deliveryIn(currency, { deliveryFee: amountOrNull(fee), freeDeliveryThreshold: amountOrNull(threshold) }, data.base) : null;
  const converted = currency ? { fee: fromUsd(data.base.deliveryFee, currency), threshold: fromUsd(data.base.freeDeliveryThreshold, currency) } : null;
  const name = validCode ? currencyName(upperCode, adminLocale) : null;
  const mapped = row?.locales ?? [];
  const previewLocales: LocaleCode[] = mapped.length > 0 ? mapped : isLocaleCode(adminLocale) ? [adminLocale] : [DEFAULT_LOCALE];
  const locked = formState.isSubmitting;
  const format = useFormatter();
  const { setValue } = form;

  // USD (the base) has a fixed rate and no overrides; its fields are hidden, so keep their values valid.
  useEffect(() => {
    if (!typingBase) return;
    setValue("rate", 1);
    setValue("deliveryFee", null);
    setValue("freeDeliveryThreshold", null);
  }, [typingBase, setValue]);

  const symbolExample = (position: "before" | "after"): string =>
    validCode ? formatMoney(fromUsd(SAMPLE_PRICE_USD, displayCurrency(upperCode, 1, position)), displayCurrency(upperCode, 1, position), adminLocale) : "";
  const symbolOptions = CURRENCY_SYMBOL_POSITIONS.map((position) => ({
    value: position,
    label: position === "auto" || !validCode ? t(`symbol.${position}`) : t(`symbolOption.${position}`, { example: symbolExample(position) }),
  }));

  async function requestClose() {
    if (locked) return;
    if (formState.isDirty) {
      const ok = await confirm({ title: tForm("discardTitle"), description: tForm("discardText"), confirmLabel: tForm("discard"), cancelLabel: tForm("keepEditing"), destructive: true });
      if (!ok) return;
    }
    onClose();
  }

  const amount = (chunks: ReactNode, lang: string) => (
    <span lang={lang} className="font-semibold whitespace-nowrap text-foreground">
      {chunks}
    </span>
  );

  function previewOf(locale: LocaleCode, cur: DisplayCurrency): ReactNode {
    if (!delivery) return null;
    const money = (value: number) => formatMoney(value, cur, locale);
    return (
      <>
        <p>{t.rich("preview.price", { usd: formatMoney(SAMPLE_PRICE_USD, BASE_DISPLAY_CURRENCY, adminLocale), price: money(fromUsd(SAMPLE_PRICE_USD, cur)), amount: (chunks) => amount(chunks, locale) })}</p>
        <p>
          {delivery.deliveryFee === 0 || delivery.freeDeliveryThreshold === 0
            ? t("preview.deliveryFree")
            : t.rich("preview.delivery", { fee: money(delivery.deliveryFee), threshold: money(delivery.freeDeliveryThreshold), amount: (chunks) => amount(chunks, locale) })}
        </p>
      </>
    );
  }

  const title = row ? t("editTitle", { code: row.code }) : t("addTitle");

  return (
    <>
      <Drawer open onClose={() => void requestClose()} title={title} description={name ?? undefined} dismissible={!locked} size="md">
        <AdminForm
          form={form}
          aria-label={title}
          resetOnSuccess={false}
          onSubmit={async (values) => {
            const result = await saveCurrencyAction({ originalCode: row?.code ?? null, values });
            if (result.ok) {
              notify.success(result.created ? t("created", { code: result.code }) : t("saved", { code: result.code }));
              form.reset(form.getValues());
              onSaved(result.data);
            }
            return result;
          }}
        >
          <TextField
            control={control}
            name="code"
            label={t("fields.code")}
            description={row ? undefined : t("fields.codeHint")}
            required
            maxLength={3}
            autoComplete="off"
            normalize={(value) => value.toUpperCase().replace(/[^A-Z]/g, "")}
            disabled={row !== null}
            dir="ltr"
          />
          <SelectField control={control} name="symbolPosition" label={t("fields.symbolPosition")} options={symbolOptions} required />
          {typingBase ? (
            <p className="flex items-start gap-2 rounded-sm border border-border bg-surface-muted px-3 py-2 text-sm text-muted-foreground">
              <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0">
                {t("fields.rateBase")} {t("fields.overrideBase")}
              </span>
            </p>
          ) : (
            <>
              <NumberField
                control={control}
                name="rate"
                label={t("fields.rate")}
                description={t("fields.rateHint", { code: validCode ? upperCode : "…" })}
                required
                decimals={CURRENCY_RATE_DECIMALS}
                prefix={`1 ${DEFAULT_CURRENCY} =`}
                suffix={validCode ? upperCode : undefined}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <NumberField
                  control={control}
                  name="deliveryFee"
                  label={t("fields.deliveryFee", { code: validCode ? upperCode : "…" })}
                  description={converted && currency ? t("fields.overrideHint", { amount: formatMoney(converted.fee, currency, adminLocale) }) : t("fields.overrideHintNoRate")}
                  decimals={digits}
                  fixedDecimals
                  placeholder={converted ? plain(converted.fee, digits) : undefined}
                  suffix={validCode ? upperCode : undefined}
                />
                <NumberField
                  control={control}
                  name="freeDeliveryThreshold"
                  label={t("fields.threshold", { code: validCode ? upperCode : "…" })}
                  description={
                    converted && currency ? t("fields.overrideHint", { amount: formatMoney(converted.threshold, currency, adminLocale) }) : t("fields.overrideHintNoRate")
                  }
                  decimals={digits}
                  fixedDecimals
                  placeholder={converted ? plain(converted.threshold, digits) : undefined}
                  suffix={validCode ? upperCode : undefined}
                />
              </div>
            </>
          )}

          <section aria-labelledby="currency-preview-title" className="space-y-2 rounded-sm border border-brand-100 bg-brand-50 px-3 py-3 text-sm text-brand-900">
            <h3 id="currency-preview-title" className="flex items-center gap-2 font-semibold">
              <Eye aria-hidden="true" className="size-4 shrink-0" />
              {t("preview.title")}
            </h3>
            {currency ? (
              <>
                {mapped.length === 0 && <p className="text-xs">{t("preview.unmapped", { language: getLocaleConfig(previewLocales[0]).nativeName })}</p>}
                <ul className="space-y-2" aria-live="polite">
                  {previewLocales.map((locale) => (
                    <li key={locale} className="min-w-0 wrap-break-word">
                      <p lang={locale} className="text-xs font-medium tracking-wide text-brand-800 uppercase">
                        {getLocaleConfig(locale).nativeName}
                      </p>
                      {previewOf(locale, currency)}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-xs">{t("preview.invalid")}</p>
            )}
          </section>

          <FormActions
            sticky={false}
            onCancel={onClose}
            saveLabel={row ? tCommon("save") : t("add")}
            extra={
              row && !isBase ? (
                <Button
                  variant="dangerGhost"
                  icon={Trash2}
                  disabled={locked || mapped.length > 0}
                  aria-describedby={mapped.length > 0 ? "currency-delete-blocked" : undefined}
                  onClick={() => onDelete(row.code)}
                >
                  {tCommon("delete")}
                </Button>
              ) : undefined
            }
          />
          {row && !isBase && mapped.length > 0 && (
            <p id="currency-delete-blocked" className="text-xs text-muted-foreground">
              {t("deleteBlocked", { languages: format.list(mapped.map((locale) => getLocaleConfig(locale).nativeName), { type: "conjunction" }) })}
            </p>
          )}
        </AdminForm>
      </Drawer>
      {dialog}
    </>
  );
}
