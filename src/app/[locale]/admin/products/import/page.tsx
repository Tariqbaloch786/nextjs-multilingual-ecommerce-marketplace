import { CircleAlert } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CsvDownloads } from "@/components/admin/products/csv/CsvDownloads";
import { CsvFormatGuide } from "@/components/admin/products/csv/CsvFormatGuide";
import { CsvReferenceLists } from "@/components/admin/products/csv/CsvReferenceLists";
import { defaultExportDelimiter } from "@/components/admin/products/csv/csv-shared";
import { ProductImportView } from "@/components/admin/products/csv/ProductImportView";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { routing } from "@/i18n/routing";
import { isAdmin, isUnlinkedSeller, requireStaffPage } from "@/lib/admin/access";
import { getProductCsvReference } from "@/lib/admin/product-csv";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.productCsv" });
  return { title: t("title") };
}

/**
 * /admin/products/import — products.csv / variants.csv import with a dry-run report and an
 * atomic commit (staff; sellers only reach their own products, enforced by the actions in
 * src/actions/admin/product-csv.ts). Step 1 offers templates and exports
 * (GET /api/admin/products/export); the aside documents the format and lists the codes.
 */
export default async function ProductImportPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const user = await requireStaffPage(locale, "/admin/products/import");

  const [reference, t, tNav] = await Promise.all([getProductCsvReference(user, locale), getTranslations("admin.productCsv"), getTranslations("admin.nav")]);
  const admin = isAdmin(user);
  const unlinked = isUnlinkedSeller(user);

  return (
    <>
      <PageHeader
        title={t("title")}
        description={admin ? t("description") : t("sellerDescription")}
        breadcrumbs={[{ label: tNav("products"), href: "/admin/products" }, { label: t("breadcrumb") }]}
        back={{ href: "/admin/products", label: tNav("products") }}
      />
      {unlinked && (
        <p role="note" className="mb-4 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 wrap-break-word">{t("notLinked")}</span>
        </p>
      )}
      {/* The guide sits beside the import only on very wide screens; below that the report gets the full width. */}
      <div className="grid min-w-0 gap-6 2xl:grid-cols-[minmax(0,1fr)_22rem] 2xl:items-start">
        <div className="min-w-0 space-y-6">
          <section aria-labelledby="csv-download-title" className="rounded-md border border-border bg-surface p-4 md:p-5">
            <h2 id="csv-download-title" className="text-lg font-semibold">
              {t("download.title")}
            </h2>
            <p className="mt-1 mb-4 text-sm text-muted-foreground">{t("download.description")}</p>
            <CsvDownloads locale={locale} defaultDelimiter={defaultExportDelimiter(locale)} />
          </section>
          <ProductImportView locale={locale} disabled={unlinked} />
        </div>
        <aside className="min-w-0 space-y-6">
          <CsvFormatGuide isAdmin={admin} />
          <CsvReferenceLists reference={reference} isAdmin={admin} />
        </aside>
      </div>
    </>
  );
}
