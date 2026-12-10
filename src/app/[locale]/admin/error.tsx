"use client";

import { useTranslations } from "next-intl";
import { ErrorBoundaryView } from "@/components/errors/ErrorBoundaryView";

type Props = {
  error: Error & { digest?: string };
  reset: () => void;
};

/** Error boundary for admin pages: rendered inside the admin chrome, with a way back to the dashboard. */
export default function AdminError({ error, reset }: Props) {
  const t = useTranslations("admin.shell");
  return (
    <ErrorBoundaryView
      error={error}
      reset={reset}
      homeHref="/admin"
      homeLabel={t("notFound.backToDashboard")}
      description={t("error.description")}
    />
  );
}
