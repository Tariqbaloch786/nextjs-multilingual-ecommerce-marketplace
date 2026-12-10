"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { startTransition, useEffect } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import { ErrorState, errorPrimaryButtonClass, errorSecondaryButtonClass } from "./ErrorState";

export interface ErrorBoundaryViewProps {
  error: Error & { digest?: string };
  reset: () => void;
  /** "page" without surrounding chrome, "section" inside a layout. */
  variant?: "page" | "section";
  /** Where the secondary link goes ("/" storefront home, "/admin" dashboard). */
  homeHref?: "/" | "/admin";
  /** Translated label of that link. */
  homeLabel?: string;
  /** Translated description (defaults to errors.page.description). */
  description?: string;
}

/**
 * Body of the error.tsx boundaries: what happened, "Try again" (re-fetches
 * the server components of the failed segment, then re-renders it) and a
 * way out. Production errors from the server carry only a digest (the
 * message is hidden by Next.js); it is shown as a reference for support.
 */
export function ErrorBoundaryView({ error, reset, variant = "section", homeHref = "/", homeLabel, description }: ErrorBoundaryViewProps) {
  const t = useTranslations();
  const router = useRouter();

  useEffect(() => {
    console.error(error);
  }, [error]);

  const retry = () => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  };

  return (
    <ErrorState
      variant={variant}
      icon={<TriangleAlert aria-hidden="true" className="size-10" />}
      title={t("errors.page.title")}
      description={description ?? t("errors.page.description")}
      reference={error.digest ? t("errors.page.reference", { digest: error.digest }) : undefined}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
        <button type="button" onClick={retry} className={errorPrimaryButtonClass}>
          <RotateCcw aria-hidden="true" className="size-4" />
          {t("common.retry")}
        </button>
        <Link href={homeHref} className={errorSecondaryButtonClass}>
          {homeLabel ?? t("errors.goHome")}
        </Link>
      </div>
    </ErrorState>
  );
}
