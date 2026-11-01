"use client";

import { useTranslations } from "next-intl";
import { useEffect } from "react";

type Props = {
  error: Error & { digest?: string };
  reset: () => void;
};

export default function LocaleError({ error, reset }: Props) {
  const t = useTranslations();

  useEffect(() => {
    // Error reporting service integration comes in a later phase.
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-7xl flex-col items-center justify-center px-4 py-16 text-center">
      <div className="w-full max-w-md rounded-md border border-border bg-surface p-8 shadow-sm">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          {t("errors.generic")}
        </h1>
        <button
          type="button"
          onClick={reset}
          className="mt-6 inline-flex items-center justify-center rounded-sm bg-brand-700 px-4 py-2 text-sm font-medium text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t("common.retry")}
        </button>
      </div>
    </main>
  );
}
