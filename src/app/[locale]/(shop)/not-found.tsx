import { SearchX } from "lucide-react";
import { useTranslations } from "next-intl";
import { ErrorState, errorSecondaryButtonClass } from "@/components/errors/ErrorState";
import { NotFoundSearch } from "@/components/errors/NotFoundSearch";
import { notFoundMetadata, type NotFoundMetadataProps } from "@/components/errors/not-found-metadata";
import { Link } from "@/i18n/navigation";

export function generateMetadata(props: NotFoundMetadataProps) {
  return notFoundMetadata(props);
}

/** 404 inside the storefront chrome: unknown paths ([...rest]) and missing products, categories, brands, sellers, orders. */
export default function ShopNotFound() {
  const t = useTranslations();

  return (
    <ErrorState
      icon={<SearchX aria-hidden="true" className="size-10" />}
      title={t("errors.notFound")}
      description={t("errors.notFoundDescription")}
    >
      <NotFoundSearch />
      <Link href="/" className={errorSecondaryButtonClass}>
        {t("errors.goHome")}
      </Link>
    </ErrorState>
  );
}
