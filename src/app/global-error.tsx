"use client";

import { useParams } from "next/navigation";
import {
  NextIntlClientProvider,
  useTranslations,
  type AbstractIntlMessages,
} from "next-intl";
import { useEffect, useState } from "react";
import {
  DEFAULT_LOCALE,
  getLocaleConfig,
  isLocaleCode,
  type LocaleCode,
} from "@/config/site";
import { fontClassFor, fontVariables } from "@/lib/fonts";
import "./globals.css";

type Props = {
  error: Error & { digest?: string };
  reset: () => void;
};

/**
 * Last-resort error boundary. It replaces the root layout
 * (src/app/[locale]/layout.tsx) when that layout itself fails, so it has to
 * render <html> and <body> and cannot rely on the locale provider. The
 * messages for the current locale are loaded lazily on the client.
 */
export default function GlobalError({ error, reset }: Props) {
  const params = useParams<{ locale?: string }>();
  const requested = params?.locale;
  const locale: LocaleCode =
    requested && isLocaleCode(requested) ? requested : DEFAULT_LOCALE;
  const { dir } = getLocaleConfig(locale);
  const [messages, setMessages] = useState<AbstractIntlMessages | null>(null);

  useEffect(() => {
    // Error reporting service integration comes in a later phase.
    console.error(error);
  }, [error]);

  useEffect(() => {
    let active = true;
    import(`../../messages/${locale}.json`).then((mod) => {
      if (active) setMessages(mod.default as AbstractIntlMessages);
    });
    return () => {
      active = false;
    };
  }, [locale]);

  return (
    <html lang={locale} dir={dir} data-locale={locale} className={fontVariables}>
      <body className={`${fontClassFor(locale)} min-h-dvh antialiased`}>
        {messages && (
          <NextIntlClientProvider locale={locale} messages={messages}>
            <GlobalErrorContent reset={reset} />
          </NextIntlClientProvider>
        )}
      </body>
    </html>
  );
}

function GlobalErrorContent({ reset }: { reset: () => void }) {
  const t = useTranslations();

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
