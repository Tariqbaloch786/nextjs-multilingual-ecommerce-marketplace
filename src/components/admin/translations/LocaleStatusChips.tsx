import { CircleAlert, CircleCheck, CircleDashed, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { LOCALE_CODES, getLocaleConfig, type LocaleCode } from "@/config/site";
import type { TranslationStatus } from "@/lib/admin/translatable";

/** Icon + colour per status (the icon shape, not only the colour, tells them apart). */
export const STATUS_STYLE: Record<TranslationStatus, { icon: LucideIcon; className: string; tone: "success" | "warning" | "neutral" }> = {
  translated: { icon: CircleCheck, className: "border-green-200 bg-green-50 text-green-800", tone: "success" },
  needsReview: { icon: CircleAlert, className: "border-amber-200 bg-amber-50 text-amber-800", tone: "warning" },
  missing: { icon: CircleDashed, className: "border-neutral-200 bg-neutral-50 text-neutral-600", tone: "neutral" },
};

/**
 * One chip per locale ("de ✓", "fr !", …) with the language and status spelled out for
 * screen readers and as a tooltip. Server- and client-safe.
 */
export function LocaleStatusChips({
  statuses,
  focus,
  locales = LOCALE_CODES,
}: {
  statuses: Record<LocaleCode, TranslationStatus>;
  /** Locale highlighted by the current filter. */
  focus?: LocaleCode | null;
  locales?: readonly LocaleCode[];
}) {
  const t = useTranslations("admin.translations");
  return (
    <ul className="flex min-w-0 flex-wrap gap-1">
      {locales.map((locale) => {
        const status = statuses[locale];
        const style = STATUS_STYLE[status];
        const Icon = style.icon;
        const label = t("localeStatus", { language: getLocaleConfig(locale).nativeName, status: t(`status.${status}`) });
        return (
          <li
            key={locale}
            title={label}
            className={`inline-flex h-6 items-center gap-1 rounded-xs border px-1.5 text-xs leading-none font-medium ${style.className} ${
              focus === locale ? "ring-2 ring-brand-600 ring-offset-1" : ""
            }`}
          >
            <Icon aria-hidden="true" className="size-3 shrink-0" />
            <span aria-hidden="true">{locale}</span>
            <span className="sr-only">{label}</span>
          </li>
        );
      })}
    </ul>
  );
}
