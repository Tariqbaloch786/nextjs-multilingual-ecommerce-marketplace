"use client";

import { Download, FileDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { buttonClasses } from "@/components/admin/ui/Button";
import type { LocaleCode } from "@/config/site";
import { CSV_EXPORT_DELIMITERS, productExportHref, type CsvExportDelimiter, type CsvFileKind } from "./csv-shared";

type Props = {
  /** Admin UI locale (category paths in the export). */
  locale: LocaleCode;
  defaultDelimiter: CsvExportDelimiter;
};

/**
 * Step 1 of the import page: separator choice (comma + decimal point, or semicolon + decimal
 * comma for Excel in de / fr / ru / es / pt-BR), templates (header + up to 3 rows) and full
 * exports of products.csv / variants.csv. Plain <a download> links to the export route.
 */
export function CsvDownloads({ locale, defaultDelimiter }: Props) {
  const t = useTranslations("admin.productCsv.download");
  const id = useId();
  const [delimiter, setDelimiter] = useState<CsvExportDelimiter>(defaultDelimiter);

  const link = (file: CsvFileKind, template: boolean, label: string, primary = false) => (
    <a
      href={productExportHref({ file, template, delimiter, locale })}
      download
      className={buttonClasses({ variant: primary ? "primary" : "secondary", size: "sm", className: "max-w-full" })}
    >
      {template ? <FileDown aria-hidden="true" className="size-4" /> : <Download aria-hidden="true" className="size-4" />}
      <span className="truncate">{label}</span>
    </a>
  );

  return (
    <div className="space-y-4">
      <fieldset className="min-w-0">
        <legend className="text-sm font-medium text-foreground">{t("separator")}</legend>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
          {CSV_EXPORT_DELIMITERS.map((value) => (
            <label key={value} className="flex min-w-0 cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name={`${id}-delimiter`}
                value={value}
                checked={delimiter === value}
                onChange={() => setDelimiter(value)}
                aria-describedby={`${id}-hint`}
                className="size-4 accent-brand-700"
              />
              <span className="min-w-0">{value === "comma" ? t("separatorComma") : t("separatorSemicolon")}</span>
            </label>
          ))}
        </div>
        <p id={`${id}-hint`} className="mt-1.5 text-xs text-muted-foreground">
          {t("separatorHint")}
        </p>
      </fieldset>

      <div className="min-w-0">
        <h3 className="text-sm font-medium text-foreground">{t("templates")}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("templateHint")}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {link("products", true, t("templateProducts"), true)}
          {link("variants", true, t("templateVariants"))}
        </div>
      </div>

      <div className="min-w-0">
        <h3 className="text-sm font-medium text-foreground">{t("exports")}</h3>
        <div className="mt-2 flex flex-wrap gap-2">
          {link("products", false, t("exportProducts"))}
          {link("variants", false, t("exportVariants"))}
        </div>
      </div>
    </div>
  );
}
