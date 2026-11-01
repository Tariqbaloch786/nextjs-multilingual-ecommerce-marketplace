import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AttributesTable } from "@/components/admin/catalog/AttributesTable";
import { ATTRIBUTES_TABLE } from "@/components/admin/catalog/table-config";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { routing } from "@/i18n/routing";
import { requireAdminPage } from "@/lib/admin/access";
import { getNextAttributeSortOrder, listAdminAttributes } from "@/lib/admin/catalog";
import { hasActiveFilters, parseTableParams } from "@/lib/admin/table-params";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.attributes" });
  return { title: t("title") };
}

function keptQuery(raw: Record<string, string | string[] | undefined>): string {
  const kept = new URLSearchParams();
  for (const key of ["edit", "new"] as const) {
    const value = Array.isArray(raw[key]) ? raw[key][0] : raw[key];
    if (typeof value === "string" && /^\d{1,10}$/.test(value)) kept.set(key, value);
  }
  const query = kept.toString();
  return query ? `?${query}` : "";
}

/** /admin/attributes — attributes with their values, the editor drawer and usage guards (ADMIN only). */
export default async function AttributesPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const user = await requireAdminPage(locale, `/admin/attributes${keptQuery(raw)}`);

  const table = parseTableParams(raw, ATTRIBUTES_TABLE);
  const [list, nextSortOrder, t, tNav] = await Promise.all([
    listAdminAttributes(user, locale, table),
    getNextAttributeSortOrder(user),
    getTranslations("admin.attributes"),
    getTranslations("admin.nav"),
  ]);
  const catalogEmpty = list.total === 0 && table.q === "" && !hasActiveFilters(table);

  return (
    <>
      <PageHeader title={t("title")} description={t("description")} breadcrumbs={[{ label: tNav("catalog") }, { label: t("title") }]} />
      <AttributesTable
        rows={list.rows}
        total={list.total}
        page={list.page}
        pageSize={list.pageSize}
        pageCount={list.pageCount}
        catalogEmpty={catalogEmpty}
        nextSortOrder={nextSortOrder}
      />
    </>
  );
}
