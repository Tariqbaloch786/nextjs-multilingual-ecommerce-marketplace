import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { STATUS_TABS, type StatusTab } from "@/components/admin/translations/table-config";

/**
 * Status filter of the Translations page as a row of links (server component):
 * "Needs work" (default) · Missing · Needs review · Translated · All. Scrolls
 * horizontally on narrow screens.
 */
export function StatusTabs({ active, hrefFor }: { active: StatusTab; hrefFor: (status: StatusTab) => string }) {
  const t = useTranslations("admin.translations.statusTabs");
  return (
    <nav aria-label={t("label")} className="scrollbar-hide mb-3 overflow-x-auto border-b border-border">
      <ul className="-mb-px flex min-w-max">
        {STATUS_TABS.map((status) => {
          const selected = status === active;
          return (
            <li key={status}>
              <Link
                href={hrefFor(status)}
                aria-current={selected ? "page" : undefined}
                className={`flex h-10 items-center border-b-2 px-3 text-sm whitespace-nowrap focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 ${
                  selected ? "border-brand-700 font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {t(status)}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
