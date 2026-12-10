import { ShieldX } from "lucide-react";
import type { Metadata } from "next";
import { hasLocale, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";

export async function generateMetadata({ params }: { params?: Promise<{ locale?: string }> }): Promise<Metadata> {
  const locale = (await params)?.locale;
  if (!locale || !hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.shell.forbidden" });
  return { title: t("title") };
}

/**
 * 403 inside the admin shell (forbidden() with experimental.authInterrupts):
 * a seller opening another seller's product. Product ids are public on the
 * storefront (/p/{id}), so saying "not yours" reveals nothing; unknown ids,
 * and other sellers' orders, customers or reviews, stay 404 (not-found.tsx).
 */
export default function AdminForbidden() {
  const t = useTranslations("admin.shell.forbidden");
  return (
    <div className="flex justify-center py-8 md:py-16">
      <div className="w-full max-w-md rounded-md border border-border bg-surface p-6 text-center md:p-8">
        <ShieldX aria-hidden="true" className="mx-auto size-10 text-muted-foreground" />
        <h1 className="mt-3 text-xl font-bold tracking-tight wrap-break-word">{t("title")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t("description")}</p>
        <Link
          href="/admin/products"
          className="mt-6 inline-flex min-h-10 items-center justify-center rounded-sm bg-brand-700 px-4 py-2 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          {t("backToProducts")}
        </Link>
      </div>
    </div>
  );
}
