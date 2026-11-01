import { ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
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
          <Link href="/" className="hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
            {t("home")}
          </Link>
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
                  <Link
                    href={`/c/${item.slug}`}
                    className="hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                  >
                    {item.name}
                  </Link>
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
