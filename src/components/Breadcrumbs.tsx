import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { IntentLink } from "@/components/layout/IntentLink";
import type { Breadcrumb } from "@/lib/i18n-db";

type Props = {
  /** Root → current page (the last item is rendered as plain text). */
  items: Breadcrumb[];
};

export function Breadcrumbs({ items }: Props) {
  const t = useTranslations("nav");

  return (
    <nav aria-label={t("categories")} className="text-sm text-muted-foreground">
      <ol className="flex flex-wrap items-center gap-1">
        <li className="flex items-center gap-1">
          {/* Prefetched on hover / touch / focus: the home page payload is large and these links are on every product and category page. */}
          <IntentLink href="/" className="hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
            {t("home")}
          </IntentLink>
          <ChevronRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
        </li>
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <li key={item.id} className="flex items-center gap-1">
              {last ? (
                <span aria-current="page" className="text-foreground">
                  {item.name}
                </span>
              ) : (
                <>
                  <IntentLink
                    href={`/c/${item.slug}`}
                    className="hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                  >
                    {item.name}
                  </IntentLink>
                  <ChevronRight aria-hidden="true" className="size-3.5 rtl:rotate-180" />
                </>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
