"use client";

import { CheckCheck, Info, Languages } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { EntityTranslationsState } from "@/components/admin/catalog/use-entity-translations";
import { Button } from "@/components/admin/ui/Button";
import { TranslationTabs } from "@/components/admin/ui/TranslationTabs";
import { LOCALE_CODES, isLocaleCode } from "@/config/site";
import { SOURCE_LOCALE } from "@/lib/admin/translatable";

/**
 * TranslationTabs wired to useEntityTranslations: live status dots, "Translate from
 * English" / "Translate N missing" (saved entities only — on a new entity a disabled
 * button and `saveFirstHint` explain why), the amber "needs review" notice with
 * "Mark reviewed", and the English-is-required hint on the English tab.
 * `children` renders the fields of `state.locale`.
 */
export function EditorTranslationTabs({ state, saveFirstHint, children }: { state: EntityTranslationsState; saveFirstHint: string; children: ReactNode }) {
  const t = useTranslations("admin.categories.shared");
  const tTabs = useTranslations("admin.translationTabs");
  const tEditor = useTranslations("admin.translations.editor");
  const isNew = state.entityId === null;
  const { locale } = state;
  const needsReview = state.statuses[locale] === "needsReview";
  const busyLocale = state.busy === "all" ? "all" : state.busy !== null && state.busy !== "review" && isLocaleCode(state.busy) ? state.busy : null;

  return (
    <>
      <TranslationTabs
        locales={LOCALE_CODES}
        statuses={state.statuses}
        value={locale}
        onChange={state.setLocale}
        onTranslate={state.translateOne}
        onTranslateAllMissing={state.translateMissing}
        busyLocale={busyLocale}
        errorLocales={state.errorLocales}
        readOnly={isNew}
      >
        <div className="space-y-4">
          {locale === SOURCE_LOCALE ? (
            <p className="flex items-start gap-2 text-xs text-muted-foreground">
              <Info aria-hidden="true" className="mt-px size-3.5 shrink-0" />
              <span>{t("englishRequired")}</span>
            </p>
          ) : (
            isNew && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-sm border border-border bg-surface-muted px-3 py-2">
                <Button size="sm" icon={Languages} disabled aria-describedby={`save-first-${locale}`}>
                  {tTabs("translateFromEnglish")}
                </Button>
                <p id={`save-first-${locale}`} className="min-w-0 flex-[1_1_12rem] text-xs text-muted-foreground">
                  {saveFirstHint}
                </p>
              </div>
            )
          )}
          {needsReview && !isNew && (
            <div role="note" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-sm border border-amber-200 bg-amber-50 px-3 py-2">
              <p className="min-w-0 flex-[1_1_14rem] text-sm text-amber-900">{tEditor("machineTranslated")}</p>
              <Button size="sm" icon={CheckCheck} loading={state.busy === "review"} disabled={state.busy !== null} onClick={() => void state.markReviewed(locale)}>
                {tEditor("markReviewed")}
              </Button>
            </div>
          )}
          {children}
        </div>
      </TranslationTabs>
      {state.dialog}
    </>
  );
}
