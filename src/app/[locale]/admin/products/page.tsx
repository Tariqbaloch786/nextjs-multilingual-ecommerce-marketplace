import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ProductsTable } from "@/components/admin/products/ProductsTable";
import { EXPORT_PARAM_KEYS, PRODUCTS_TABLE } from "@/components/admin/products/table-config";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { getLocaleConfig } from "@/config/site";
import { routing } from "@/i18n/routing";
import { isAdmin, isUnlinkedSeller, requireStaffPage } from "@/lib/admin/access";
import { getProductListFilterOptions, listAdminProducts } from "@/lib/admin/products";
import { hasActiveFilters, parseTableParams, type TableParams } from "@/lib/admin/table-params";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.products" });
  return { title: t("title") };
}

/** Query string of the page itself (login `next`), without paging noise. */
function pageQuery(raw: Record<string, string | string[] | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, item);
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/** /api/admin/products/export with the table's current search and filters (P2's route; same parameter format). */
function exportHrefOf(table: TableParams<typeof PRODUCTS_TABLE>, admin: boolean): string {
  const query = new URLSearchParams({ file: "products" });
  for (const key of EXPORT_PARAM_KEYS) {
    if (key === "q") {
      if (table.q) query.set("q", table.q);
    } else if (key === "category") {
      if (table.filters.category !== null) query.set("category", String(table.filters.category));
    } else if (key === "brand") {
      if (table.filters.brand.length > 0) query.set("brand", table.filters.brand.join(","));
    } else if (key === "status") {
      if (table.filters.status) query.set("status", table.filters.status);
    } else if (key === "seller") {
      if (admin && table.filters.seller.length > 0) query.set("seller", table.filters.seller.join(","));
    }
  }
  return `/api/admin/products/export?${query.toString()}`;
}

/**
 * /admin/products — the catalog (sellers: their own products): search by name / SKU,
 * filters (category subtree, brands, seller, status, low stock), sorting, bulk
 * activate / deactivate / delete, CSV export and import links.
 */
export default async function ProductsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const user = await requireStaffPage(locale, `/admin/products${pageQuery(raw)}`);

  const table = parseTableParams(raw, PRODUCTS_TABLE);
  const [list, filterOptions, t, tNav] = await Promise.all([
    listAdminProducts(user, locale, table),
    getProductListFilterOptions(user, locale),
    getTranslations("admin.products"),
    getTranslations("admin.nav"),
  ]);
  const admin = isAdmin(user);

  return (
    <>
      <PageHeader
        title={t("title")}
        description={admin ? t("description") : t("sellerDescription")}
        breadcrumbs={admin ? [{ label: tNav("catalog") }, { label: t("title") }] : [{ label: t("title") }]}
      />
      <ProductsTable
        list={list}
        filterOptions={filterOptions}
        isAdmin={admin}
        canCreate={!isUnlinkedSeller(user)}
        currency={getLocaleConfig(locale).currency}
        exportHref={exportHrefOf(table, admin)}
        filtered={hasActiveFilters(table)}
      />
    </>
  );
}
