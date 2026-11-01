"use client";

import { Banknote, Pencil, Plus, Trash2 } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { deleteCurrencyAction } from "@/actions/admin/currencies";
import { CurrencyEditorDrawer } from "@/components/admin/settings/CurrencyEditorDrawer";
import { currencyName, deliveryIn } from "@/components/admin/settings/currency-ui";
import { LocaleCurrencyForm } from "@/components/admin/settings/LocaleCurrencyForm";
import { SettingsSection } from "@/components/admin/settings/SettingsSection";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import type { AdminCurrencyRow, CurrencySettingsData } from "@/lib/admin/currencies";
import { displayCurrency, formatMoney } from "@/lib/money";

type Editing = { code: string | null } | null;

/**
 * Currencies section (table on md+, cards on phones; add / edit in a drawer, delete
 * with confirmation) and the Language currencies form below it. Both share the
 * settings data the actions return after every write.
 */
export function CurrencySettings({ initial }: { initial: CurrencySettingsData }) {
  const t = useTranslations("admin.settings.currencies");
  const tCommon = useTranslations("admin.common");
  const tTable = useTranslations("admin.table");
  const format = useFormatter();
  const adminLocale = useLocale();
  const notify = useAdminToast();
  const { confirm, dialog } = useConfirm();
  const [data, setData] = useState<CurrencySettingsData>(initial);
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<string | null>(null);

  const languages = (locales: readonly LocaleCode[]) => format.list(locales.map((locale) => getLocaleConfig(locale).nativeName), { type: "conjunction" });

  async function remove(code: string) {
    const ok = await confirm({ title: t("confirmDeleteTitle", { code }), description: t("confirmDeleteText"), confirmLabel: tCommon("delete"), destructive: true });
    if (!ok) return;
    setDeleting(code);
    try {
      const result = await deleteCurrencyAction({ code });
      if (result.ok) {
        setData(result.data);
        setEditing(null);
        notify.success(t("deleted", { code }));
      } else if (result.error === "in_use" && "locales" in result) {
        notify.error(t("inUse", { code, languages: languages(result.locales) }));
      } else if (result.error === "invalid_state" && "reason" in result) {
        notify.error(t("baseNotDeletable"));
      } else {
        notify.actionError(result.error);
      }
    } catch {
      notify.actionError("unknown");
    } finally {
      setDeleting(null);
    }
  }

  function cells(row: AdminCurrencyRow) {
    const currency = displayCurrency(row.code, row.rate, row.symbolPosition);
    const delivery = deliveryIn(currency, row, data.base);
    const money = (value: number) => formatMoney(value, currency, adminLocale);
    const source = (overridden: boolean) => (row.isBase ? t("storeSetting") : overridden ? t("override") : t("converted"));
    return {
      name: currencyName(row.code, adminLocale),
      rate: format.number(row.isBase ? 1 : row.rate, { maximumFractionDigits: 6 }),
      symbol: t(`symbol.${row.symbolPosition}`),
      fee: money(delivery.deliveryFee),
      feeSource: source(delivery.feeOverridden),
      threshold: money(delivery.freeDeliveryThreshold),
      thresholdSource: source(delivery.thresholdOverridden),
      languages: row.locales.length > 0 ? languages(row.locales) : t("noLanguages"),
      updated: row.updatedAt ? format.dateTime(new Date(row.updatedAt), { dateStyle: "medium", timeStyle: "short" }) : t("never"),
    };
  }

  function actions(row: AdminCurrencyRow) {
    const blocked = row.locales.length > 0;
    return (
      <div className="flex items-center justify-end gap-1">
        <Button size="iconSm" variant="ghost" icon={Pencil} aria-label={t("edit", { code: row.code })} title={t("edit", { code: row.code })} onClick={() => setEditing({ code: row.code })} />
        {!row.isBase && (
          <Button
            size="iconSm"
            variant="dangerGhost"
            icon={Trash2}
            loading={deleting === row.code}
            disabled={deleting !== null || blocked}
            aria-label={t("delete", { code: row.code })}
            title={blocked ? t("deleteBlocked", { languages: languages(row.locales) }) : t("delete", { code: row.code })}
            onClick={() => void remove(row.code)}
          />
        )}
      </div>
    );
  }

  const codeCell = (row: AdminCurrencyRow, name: string | null) => (
    <div className="min-w-0">
      <p className="flex flex-wrap items-center gap-2 font-semibold">
        <span dir="ltr">{row.code}</span>
        {row.isBase && (
          <StatusBadge tone="brand" dot={false}>
            {t("base")}
          </StatusBadge>
        )}
      </p>
      {name && <p className="text-xs text-muted-foreground wrap-break-word">{name}</p>}
    </div>
  );

  const amountCell = (value: string, source: string) => (
    <>
      <span className="block whitespace-nowrap tabular-nums">{value}</span>
      <span className="block text-xs text-muted-foreground">{source}</span>
    </>
  );

  return (
    <>
      <SettingsSection
        id="settings-currencies"
        anchor="currencies"
        icon={Banknote}
        title={t("title")}
        description={t("description")}
        actions={
          <Button size="sm" variant="primary" icon={Plus} onClick={() => setEditing({ code: null })}>
            {t("add")}
          </Button>
        }
      >
        {/* Phones: one card per currency. */}
        <ul className="space-y-3 md:hidden" aria-label={t("listLabel")}>
          {data.currencies.map((row) => {
            const c = cells(row);
            return (
              <li key={row.code} className="rounded-sm border border-border p-3">
                <div className="flex items-start justify-between gap-2">
                  {codeCell(row, c.name)}
                  {actions(row)}
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{t("columns.rate")}</dt>
                    <dd className="tabular-nums wrap-break-word">
                      {c.rate} <span dir="ltr">{row.code}</span>
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{t("columns.symbol")}</dt>
                    <dd className="wrap-break-word">{c.symbol}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{t("columns.deliveryFee")}</dt>
                    <dd>{amountCell(c.fee, c.feeSource)}</dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{t("columns.threshold")}</dt>
                    <dd>{amountCell(c.threshold, c.thresholdSource)}</dd>
                  </div>
                  <div className="col-span-2 min-w-0">
                    <dt className="text-xs text-muted-foreground">{t("columns.languages")}</dt>
                    <dd className="wrap-break-word">{c.languages}</dd>
                  </div>
                  <div className="col-span-2 min-w-0">
                    <dt className="text-xs text-muted-foreground">{t("columns.updated")}</dt>
                    <dd className="wrap-break-word">{c.updated}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>

        {/* md and up: a table. */}
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-start text-sm">
            <caption className="sr-only">{t("listLabel")}</caption>
            <thead>
              <tr className="border-b border-border text-xs text-muted-foreground">
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t("columns.currency")}
                </th>
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t("columns.rate")}
                </th>
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t("columns.symbol")}
                </th>
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t("columns.deliveryFee")}
                </th>
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t("columns.threshold")}
                </th>
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t("columns.languages")}
                </th>
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t("columns.updated")}
                </th>
                <th scope="col" className="py-2 text-end font-medium">
                  <span className="sr-only">{tTable("actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.currencies.map((row) => {
                const c = cells(row);
                return (
                  <tr key={row.code} className="border-b border-border align-top last:border-b-0">
                    <td className="py-3 pe-3">{codeCell(row, c.name)}</td>
                    <td className="py-3 pe-3 whitespace-nowrap tabular-nums">
                      {c.rate} <span dir="ltr">{row.code}</span>
                    </td>
                    <td className="py-3 pe-3">{c.symbol}</td>
                    <td className="py-3 pe-3">{amountCell(c.fee, c.feeSource)}</td>
                    <td className="py-3 pe-3">{amountCell(c.threshold, c.thresholdSource)}</td>
                    <td className="max-w-48 py-3 pe-3 wrap-break-word">{c.languages}</td>
                    <td className="py-3 pe-3 text-xs text-muted-foreground">{c.updated}</td>
                    <td className="py-3">{actions(row)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </SettingsSection>

      <LocaleCurrencyForm data={data} onSaved={setData} />

      {editing && (
        <CurrencyEditorDrawer
          key={editing.code ?? "new"}
          data={data}
          code={editing.code}
          onClose={() => setEditing(null)}
          onSaved={(fresh) => {
            setData(fresh);
            setEditing(null);
          }}
          onDelete={(code) => void remove(code)}
        />
      )}
      {dialog}
    </>
  );
}
