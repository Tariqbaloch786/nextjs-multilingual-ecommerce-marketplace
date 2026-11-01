import { useFormatter, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import type { TranslationCompletion } from "@/lib/admin/translations";

/**
 * Per-locale completion bars (server component). Each bar is a link that filters the
 * table to what needs work in that language. Green = translated and reviewed, amber =
 * waiting for review, grey = missing.
 */
export function CompletionBars({
  completion,
  activeLocale,
  hrefFor,
}: {
  completion: TranslationCompletion;
  activeLocale: LocaleCode | null;
  /** Locale-less href that filters the table by `locale`. */
  hrefFor: (locale: LocaleCode) => string;
}) {
  const t = useTranslations("admin.translations.completion");
  const format = useFormatter();
  const percent = (value: number) => format.number(value / 100, { style: "percent", maximumFractionDigits: 0 });
  const share = (part: number, total: number) => (total === 0 ? 0 : (part / total) * 100);

  return (
    <section aria-labelledby="translation-completion" className="mb-4 rounded-md border border-border bg-surface p-4 md:mb-6">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="translation-completion" className="text-base font-semibold">
          {t("title")}
        </h2>
        <p className="text-sm text-muted-foreground">{completion.totalEntities === 0 ? t("nothing") : t("overall", { percent: percent(completion.percent) })}</p>
      </div>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {completion.locales.map((entry) => {
          const config = getLocaleConfig(entry.locale);
          const active = entry.locale === activeLocale;
          const label = t("barLabel", {
            language: config.nativeName,
            percent: percent(entry.percent),
            needsReview: format.number(entry.needsReview),
            missing: format.number(entry.missing),
          });
          const done = entry.missing === 0 && entry.needsReview === 0;
          return (
            <li key={entry.locale} className="min-w-0">
              <Link
                href={hrefFor(entry.locale)}
                aria-current={active ? "true" : undefined}
                title={t("showIssues", { language: config.nativeName })}
                className={`block min-w-0 rounded-sm border p-3 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${
                  active ? "border-brand-600 bg-brand-50" : "border-border"
                }`}
              >
                <span className="sr-only">{label}</span>
                <span aria-hidden="true" className="flex min-w-0 items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate text-sm font-medium">
                    <span lang={entry.locale}>{config.nativeName}</span>
                    {entry.isSource && <span className="ms-1.5 text-xs font-normal text-muted-foreground">{t("source")}</span>}
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums">{percent(entry.percent)}</span>
                </span>
                <span aria-hidden="true" className="mt-2 flex h-2 overflow-hidden rounded-full bg-neutral-200">
                  <span className="h-full bg-success" style={{ width: `${share(entry.translated, entry.total)}%` }} />
                  <span className="h-full bg-amber-400" style={{ width: `${share(entry.needsReview, entry.total)}%` }} />
                </span>
                <span aria-hidden="true" className="mt-1.5 flex min-w-0 flex-wrap gap-x-2 text-xs text-muted-foreground tabular-nums">
                  <span>{t("counts", { translated: format.number(entry.translated), total: format.number(entry.total) })}</span>
                  {done ? (
                    <span className="text-green-700">{t("complete")}</span>
                  ) : (
                    <>
                      {entry.needsReview > 0 && <span className="text-amber-700">{t("toReview", { count: entry.needsReview })}</span>}
                      {entry.missing > 0 && <span>{t("missingCount", { count: entry.missing })}</span>}
                    </>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
