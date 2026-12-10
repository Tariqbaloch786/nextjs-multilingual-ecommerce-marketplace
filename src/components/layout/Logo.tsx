import { useTranslations } from "next-intl";
import { IntentLink } from "@/components/layout/IntentLink";

/**
 * Text logo: the store name of the current locale (admin Settings → Store name;
 * SiteHeader passes getStoreName(locale)), until real artwork replaces it in a
 * branding phase. Long names are cut with an ellipsis (the full name is in the
 * tooltip) so the search field keeps its room on phones.
 */
export function Logo({ storeName, className = "" }: { storeName: string; className?: string }) {
  const t = useTranslations("header");

  return (
    <IntentLink
      href="/"
      aria-label={t("goHome")}
      title={storeName}
      className={`inline-flex min-w-0 shrink-0 items-center rounded-sm text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${className}`}
    >
      <span
        aria-hidden="true"
        className="block max-w-[12.75rem] truncate text-xl leading-7 font-extrabold tracking-tight md:max-w-[16rem] md:text-2xl md:leading-8"
      >
        {storeName}
      </span>
    </IntentLink>
  );
}
