import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { BrandsTable } from "@/components/admin/catalog/BrandsTable";
import { BRANDS_TABLE } from "@/components/admin/catalog/table-config";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { routing } from "@/i18n/routing";
import { requireAdminPage } from "@/lib/admin/access";
import { listAdminBrands } from "@/lib/admin/catalog";
import { hasActiveFilters, parseTableParams } from "@/lib/admin/table-params";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.brands" });
  return { title: t("title") };
}

/** Parameters kept in the sign-in redirect (the editor drawer). */
function keptQuery(raw: Record<string, string | string[] | undefined>): string {
  const kept = new URLSearchParams();
  for (const key of ["edit", "new"] as const) {
    const value = Array.isArray(raw[key]) ? raw[key][0] : raw[key];
    if (typeof value === "string" && /^\d{1,10}$/.test(value)) kept.set(key, value);
  }
  const query = kept.toString();
  return query ? `?${query}` : "";
}

/** /admin/brands — brands table with search, filters, the editor drawer and delete guards (ADMIN only). */
export default async function BrandsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const user = await requireAdminPage(locale, `/admin/brands${keptQuery(raw)}`);

  const table = parseTableParams(raw, BRANDS_TABLE);
  const [list, t, tNav] = await Promise.all([listAdminBrands(user, locale, table), getTranslations("admin.brands"), getTranslations("admin.nav")]);
  const catalogEmpty = list.total === 0 && table.q === "" && !hasActiveFilters(table);

  return (
    <>
      <PageHeader title={t("title")} description={t("description")} breadcrumbs={[{ label: tNav("catalog") }, { label: t("title") }]} />
      <BrandsTable rows={list.rows} total={list.total} page={list.page} pageSize={list.pageSize} pageCount={list.pageCount} catalogEmpty={catalogEmpty} />
    </>
  );
}
