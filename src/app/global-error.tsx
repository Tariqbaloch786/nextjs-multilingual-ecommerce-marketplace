"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import { useParams } from "next/navigation";
import { NextIntlClientProvider, useTranslations, type AbstractIntlMessages } from "next-intl";
import { useEffect, useState } from "react";
import { ErrorState, errorPrimaryButtonClass, errorSecondaryButtonClass } from "@/components/errors/ErrorState";
import { DEFAULT_LOCALE, getLocaleConfig, isLocaleCode, type LocaleCode } from "@/config/site";
import { fontClassFor, fontVariables } from "@/lib/fonts";
import "./globals.css";

type Props = {
  error: Error & { digest?: string };
  reset: () => void;
};

/** The locale's messages, falling back to the default locale's when that chunk cannot be loaded. */
async function loadMessages(locale: LocaleCode): Promise<{ locale: LocaleCode; messages: AbstractIntlMessages }> {
  try {
    const mod = await import(`../../messages/${locale}.json`);
    return { locale, messages: mod.default as AbstractIntlMessages };
  } catch (error) {
    if (locale === DEFAULT_LOCALE) throw error;
    const mod = await import(`../../messages/${DEFAULT_LOCALE}.json`);
    return { locale: DEFAULT_LOCALE, messages: mod.default as AbstractIntlMessages };
  }
}

/**
 * Last-resort error boundary. It replaces the root layout
 * (src/app/[locale]/layout.tsx) when that layout itself fails, so it renders
 * its own <html> and <body> and cannot rely on the layout's providers: the
 * messages of the current locale are loaded on the client. "Try again"
 * reloads the page (the failed part is the server-rendered root layout, which
 * a client-side reset cannot re-fetch); the home link is a full navigation.
 */
export default function GlobalError({ error }: Props) {
  const params = useParams<{ locale?: string }>();
  const requested = params?.locale;
  const locale: LocaleCode = requested && isLocaleCode(requested) ? requested : DEFAULT_LOCALE;
  const [loaded, setLoaded] = useState<{ locale: LocaleCode; messages: AbstractIntlMessages } | null>(null);

  useEffect(() => {
    console.error(error);
  }, [error]);

  useEffect(() => {
    let active = true;
    loadMessages(locale)
      .then((result) => {
        if (active) setLoaded(result);
      })
      .catch((loadError: unknown) => console.error(loadError));
    return () => {
      active = false;
    };
  }, [locale]);

  const shown = loaded?.locale ?? locale;
  const { dir } = getLocaleConfig(shown);

  return (
    <html lang={shown} dir={dir} data-locale={shown} className={fontVariables}>
      <body className={`${fontClassFor(shown)} min-h-dvh bg-surface-muted antialiased`}>
        {loaded && (
          <NextIntlClientProvider locale={loaded.locale} messages={loaded.messages}>
            <GlobalErrorContent locale={loaded.locale} digest={error.digest} />
          </NextIntlClientProvider>
        )}
      </body>
    </html>
  );
}

function GlobalErrorContent({ locale, digest }: { locale: LocaleCode; digest?: string }) {
  const t = useTranslations();

  return (
    <main>
      <ErrorState
        variant="page"
        icon={<TriangleAlert aria-hidden="true" className="size-10" />}
        title={t("errors.page.title")}
        description={t("errors.page.description")}
        reference={digest ? t("errors.page.reference", { digest }) : undefined}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
          <button type="button" onClick={() => window.location.reload()} className={errorPrimaryButtonClass}>
            <RotateCcw aria-hidden="true" className="size-4" />
            {t("common.retry")}
          </button>
          {/* A full page load: the client router of the failed root layout cannot be trusted. */}
          <a href={`/${locale}`} className={errorSecondaryButtonClass}>
            {t("errors.goHome")}
          </a>
        </div>
      </ErrorState>
    </main>
  );
}
