"use client";

import { useTranslations } from "next-intl";

/**
 * Screen-reader announcement for route loading skeletons (loading.tsx files receive no
 * params, so the text comes from the client messages of the root provider).
 */
export function LoadingStatus() {
  const t = useTranslations("common");
  return (
    <p role="status" className="sr-only">
      {t("loading")}
    </p>
  );
}
