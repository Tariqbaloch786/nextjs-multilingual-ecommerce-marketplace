"use client";

import { AlertCircle, Languages, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Button } from "@/components/admin/ui/Button";
import { Spinner } from "@/components/admin/ui/Spinner";
import { DEFAULT_LOCALE, getLocaleConfig, type LocaleCode } from "@/config/site";

/**
 * Locale tabs for editing translatable fields. Renders a tablist (arrow keys /
 * Home / End move AND activate; RTL-aware) with a status dot per locale —
 * green = translated, amber = needs review, grey = missing (the status is
 * also spelled out for screen readers) — and the tab panel holding `children`
 * (the fields of the selected locale).
 *
 * "Translate from English" (hidden on the English tab) calls
 * `onTranslate(value)`; "Translate all missing" calls `onTranslateAllMissing()`
 * and is shown while at least one locale is missing. `busyLocale` shows a
 * spinner on that tab ("all" for the bulk button) and disables both buttons.
 *
 * ```tsx
 * const [locale, setLocale] = useState<LocaleCode>("en");
 * <TranslationTabs locales={LOCALE_CODES} statuses={statuses} value={locale} onChange={setLocale}
 *   onTranslate={async (l) => { … }} onTranslateAllMissing={async () => { … }} busyLocale={busy}
 *   errorLocales={localesWithErrors}>
 *   <TextField control={form.control} name={`translations.${locale}.name`} label={t("name")} lang={locale} />
 * </TranslationTabs>
 * ```
 */
export type TranslationStatus = "translated" | "needsReview" | "missing";

export interface TranslationTabsProps {
  locales: readonly LocaleCode[];
  statuses: Partial<Record<LocaleCode, TranslationStatus>>;
  value: LocaleCode;
  onChange: (locale: LocaleCode) => void;
  onTranslate?: (locale: LocaleCode) => Promise<void>;
  onTranslateAllMissing?: () => Promise<void>;
  busyLocale?: LocaleCode | "all" | null;
  /** Locales whose fields currently have validation errors (red marker on the tab). */
  errorLocales?: readonly LocaleCode[];
  /** Hide the translate buttons (e.g. for sellers without the translator, or read-only views). */
  readOnly?: boolean;
  children: ReactNode;
  className?: string;
}

const DOT: Record<TranslationStatus, string> = {
  translated: "bg-success",
  needsReview: "bg-amber-500",
  missing: "bg-neutral-300",
};

/**
 * Status of one locale's translation row: missing (no row or required fields
 * empty), needsReview (row flagged by machine translation) or translated.
 */
export function translationStatusOf(row: { needsReview?: boolean | null } | null | undefined, complete = true): TranslationStatus {
  if (!row || !complete) return "missing";
  return row.needsReview ? "needsReview" : "translated";
}

export function TranslationTabs({
  locales,
  statuses,
  value,
  onChange,
  onTranslate,
  onTranslateAllMissing,
  busyLocale = null,
  errorLocales = [],
  readOnly = false,
  children,
  className,
}: TranslationTabsProps) {
  const t = useTranslations("admin.translationTabs");
  const baseId = useId();
  const tabRefs = useRef(new Map<LocaleCode, HTMLButtonElement>());
  const tabId = (locale: LocaleCode) => `${baseId}-tab-${locale}`;
  const panelId = `${baseId}-panel`;
  const missingCount = locales.filter((locale) => (statuses[locale] ?? "missing") === "missing" && locale !== DEFAULT_LOCALE).length;
  const busy = busyLocale !== null;

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const index = locales.indexOf(value);
    if (index < 0) return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    let next: number | null = null;
    if (event.key === "ArrowRight") next = rtl ? index - 1 : index + 1;
    else if (event.key === "ArrowLeft") next = rtl ? index + 1 : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = locales.length - 1;
    if (next === null) return;
    event.preventDefault();
    const locale = locales[(next + locales.length) % locales.length];
    onChange(locale);
    tabRefs.current.get(locale)?.focus();
  }

  return (
    <div className={`min-w-0 ${className ?? ""}`}>
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border">
        <div role="tablist" aria-label={t("label")} onKeyDown={onKeyDown} className="scrollbar-hide -mb-px flex max-w-full min-w-0 overflow-x-auto">
          {locales.map((locale) => {
            const status = statuses[locale] ?? "missing";
            const selected = locale === value;
            const hasError = errorLocales.includes(locale);
            const config = getLocaleConfig(locale);
            return (
              <button
                key={locale}
                ref={(element) => {
                  if (element) tabRefs.current.set(locale, element);
                  else tabRefs.current.delete(locale);
                }}
                id={tabId(locale)}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={panelId}
                tabIndex={selected ? 0 : -1}
                onClick={() => onChange(locale)}
                title={config.nativeName}
                aria-label={t(hasError ? "tabLabelWithErrors" : "tabLabel", { language: config.nativeName, status: t(`status.${status}`) })}
                className={`flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 ${
                  selected ? "border-brand-700 font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {busyLocale === locale ? <Spinner className="size-3" /> : <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${DOT[status]}`} />}
                <span lang={locale} className="hidden md:inline">
                  {config.nativeName}
                </span>
                <span className="md:hidden">{locale}</span>
                {hasError && <AlertCircle aria-hidden="true" className="size-3.5 shrink-0 text-danger" />}
              </button>
            );
          })}
        </div>
        {!readOnly && (onTranslate || onTranslateAllMissing) && (
          <div className="flex flex-wrap items-center gap-2 pb-2">
            {onTranslate && value !== DEFAULT_LOCALE && (
              <Button size="sm" icon={Languages} loading={busyLocale === value} disabled={busy} onClick={() => void onTranslate(value)}>
                {t("translateFromEnglish")}
              </Button>
            )}
            {onTranslateAllMissing && missingCount > 0 && (
              <Button size="sm" icon={Sparkles} loading={busyLocale === "all"} disabled={busy} onClick={() => void onTranslateAllMissing()}>
                {t("translateAllMissing", { count: missingCount })}
              </Button>
            )}
          </div>
        )}
      </div>
      <div id={panelId} role="tabpanel" aria-labelledby={tabId(value)} tabIndex={-1} className="pt-4 focus:outline-none">
        {children}
      </div>
    </div>
  );
}
