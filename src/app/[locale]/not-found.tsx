import { SearchX } from "lucide-react";
import { useTranslations } from "next-intl";
import { ErrorState, errorSecondaryButtonClass } from "@/components/errors/ErrorState";
import { NotFoundSearch } from "@/components/errors/NotFoundSearch";
import { notFoundMetadata, type NotFoundMetadataProps } from "@/components/errors/not-found-metadata";
import { Link } from "@/i18n/navigation";

export function generateMetadata(props: NotFoundMetadataProps) {
  return notFoundMetadata(props);
}

/**
 * 404 outside any chrome: notFound() from the root or shop layout itself
 * (e.g. an unsupported locale on a request that skipped the middleware).
 * Pages inside the storefront use (shop)/not-found.tsx, the admin admin/not-found.tsx.
 */
export default function NotFound() {
  const t = useTranslations();

  return (
    <main>
      <ErrorState
        variant="page"
        icon={<SearchX aria-hidden="true" className="size-10" />}
        title={t("errors.notFound")}
        description={t("errors.notFoundDescription")}
      >
        <NotFoundSearch />
        <Link href="/" className={errorSecondaryButtonClass}>
          {t("errors.goHome")}
        </Link>
      </ErrorState>
    </main>
  );
}
