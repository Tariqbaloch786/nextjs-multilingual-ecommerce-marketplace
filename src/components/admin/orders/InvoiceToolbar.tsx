"use client";

import { ArrowLeft, Printer } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useTransition } from "react";
import { Button, buttonClasses } from "@/components/admin/ui/Button";
import { Spinner } from "@/components/admin/ui/Spinner";
import { LOCALES, type LocaleCode } from "@/config/site";
import { Link, useRouter } from "@/i18n/navigation";

/**
 * Screen-only bar above the printable invoice (hidden when printing): back to
 * the order, the invoice language (reloads the page with ?lang=) and Print.
 */
export function InvoiceToolbar({ orderHref, lang }: { orderHref: string; lang: LocaleCode }) {
  const t = useTranslations("admin.invoice.toolbar");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const selectId = useId();

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface p-3 print:hidden">
      <Link href={orderHref} className={buttonClasses({ variant: "ghost", size: "sm" })}>
        <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t("back")}
      </Link>
      <div className="ms-auto flex flex-wrap items-center gap-2">
        <label htmlFor={selectId} className="text-sm text-muted-foreground">
          {t("language")}
        </label>
        <select
          id={selectId}
          value={lang}
          disabled={pending}
          onChange={(event) => {
            const next = event.target.value;
            startTransition(() => router.replace(`${orderHref}/invoice?lang=${encodeURIComponent(next)}`, { scroll: false }));
          }}
          className="h-8 min-w-0 rounded-sm border border-border bg-surface ps-2 pe-1 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {LOCALES.map((entry) => (
            <option key={entry.code} value={entry.code} lang={entry.code}>
              {entry.nativeName}
            </option>
          ))}
        </select>
        {pending && <Spinner className="size-4 text-muted-foreground" />}
        <Button variant="primary" size="sm" icon={Printer} onClick={() => window.print()}>
          {t("print")}
        </Button>
      </div>
      <p className="w-full text-xs text-muted-foreground">{t("hint")}</p>
    </div>
  );
}
