import { Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { getPathname } from "@/i18n/navigation";
import { errorPrimaryButtonClass } from "./ErrorState";

/** One 404 per page, so a fixed id is unique. */
const INPUT_ID = "not-found-search";

/**
 * Search box on the 404 pages: a plain GET form to /{locale}/search?q=, so it
 * works without JavaScript and in server components (no client code).
 */
export function NotFoundSearch() {
  const t = useTranslations();
  const locale = useLocale();
  const action = getPathname({ href: "/search", locale });

  return (
    <form role="search" action={action} method="get" className="flex w-full flex-col gap-2 text-start">
      <label htmlFor={INPUT_ID} className="text-sm font-medium text-foreground">
        {t("errors.notFoundSearch")}
      </label>
      <div className="flex w-full flex-col gap-2 sm:flex-row">
        <input
          id={INPUT_ID}
          type="search"
          name="q"
          required
          maxLength={60}
          enterKeyHint="search"
          autoComplete="off"
          placeholder={t("search.placeholder")}
          className="min-h-11 w-full min-w-0 flex-1 rounded-sm border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        />
        <button type="submit" className={`${errorPrimaryButtonClass} shrink-0`}>
          <Search aria-hidden="true" className="size-4" />
          {t("search.submit")}
        </button>
      </div>
    </form>
  );
}
