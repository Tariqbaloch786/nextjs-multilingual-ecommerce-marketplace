import { useFormatter, useTranslations } from "next-intl";
import { statusCounts } from "@/components/admin/catalog/translation-state";
import { LOCALE_CODES, getLocaleConfig, type LocaleCode } from "@/config/site";
import type { TranslationStatus } from "@/lib/admin/translatable";

const DOT: Record<TranslationStatus, string> = {
  translated: "bg-success",
  needsReview: "bg-amber-500",
  missing: "border border-neutral-400 bg-transparent",
};

/**
 * Compact per-language status: one dot per locale (green / amber / hollow grey, each
 * with a tooltip) and "6/8"; the whole summary is spelled out for screen readers.
 * Server- and client-safe (no client hooks besides next-intl).
 */
export function TranslationDots({ statuses, className }: { statuses: Readonly<Record<LocaleCode, TranslationStatus>>; className?: string }) {
  const t = useTranslations("admin.categories");
  const tStatus = useTranslations("admin.translations");
  const format = useFormatter();
  const counts = statusCounts(statuses);
  return (
    <span className={`inline-flex items-center gap-1.5 ${className ?? ""}`}>
      <span className="sr-only">{t("translationSummary", { complete: counts.complete, total: counts.total, review: counts.review, missing: counts.missing })}</span>
      <span aria-hidden="true" className="hidden items-center gap-0.5 sm:inline-flex">
        {LOCALE_CODES.map((locale) => (
          <span
            key={locale}
            title={tStatus("localeStatus", { language: getLocaleConfig(locale).nativeName, status: tStatus(`status.${statuses[locale]}`) })}
            className={`size-2 rounded-full ${DOT[statuses[locale]]}`}
          />
        ))}
      </span>
      <span aria-hidden="true" className={`text-xs tabular-nums ${counts.missing > 0 ? "text-muted-foreground" : counts.review > 0 ? "text-amber-800" : "text-green-800"}`}>
        {format.number(counts.complete + counts.review)}/{format.number(counts.total)}
      </span>
    </span>
  );
}
