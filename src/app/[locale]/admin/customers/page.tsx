import { Users } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CustomersTable } from "@/components/admin/customers/CustomersTable";
import { CUSTOMERS_TABLE, USER_ROLES, type CustomersTableConfig } from "@/components/admin/customers/table-config";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { routing } from "@/i18n/routing";
import { requireAdminPage } from "@/lib/admin/access";
import { listAdminCustomers } from "@/lib/admin/customers";
import { hasActiveFilters, parseTableParams, type FilterDef, type FilterKey } from "@/lib/admin/table-params";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.customers" });
  return { title: t("title") };
}

/** Query string of the current URL (kept in the login redirect). */
function queryOf(raw: Record<string, string | string[] | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, entry);
  }
  const text = query.toString();
  return text ? `?${text}` : "";
}

/**
 * /admin/customers (ADMIN only) — every account: customers, sellers and
 * administrators, with role / account state / joined filters, search by
 * name, email or phone, and sorting by joined date, orders or money spent.
 */
export default async function AdminCustomersPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  await requireAdminPage(locale, `/admin/customers${queryOf(raw)}`);

  const tableParams = parseTableParams(raw, CUSTOMERS_TABLE);
  const [list, t, tRole] = await Promise.all([
    listAdminCustomers(tableParams),
    getTranslations("admin.customers"),
    getTranslations("admin.shell.role"),
  ]);

  const filters: FilterDef<FilterKey<CustomersTableConfig>>[] = [
    { id: "role", type: "multiSelect", label: t("filters.role"), options: USER_ROLES.map((value) => ({ value, label: tRole(value) })), searchable: false },
    { id: "blocked", type: "boolean", label: t("filters.blocked"), trueLabel: t("blocked"), falseLabel: t("active") },
    { id: "joined", type: "dateRange", label: t("filters.joined") },
  ];

  const emptyState = hasActiveFilters(tableParams) ? undefined : (
    <EmptyState icon={Users} title={t("empty.title")} description={t("empty.description")} />
  );

  return (
    <>
      <PageHeader title={t("title")} description={t("description")} breadcrumbs={[{ label: t("title") }]} />
      <CustomersTable
        rows={list.rows}
        total={list.total}
        page={list.page}
        pageSize={tableParams.pageSize}
        pageCount={list.pageCount}
        currency={list.currency}
        filters={filters}
        emptyState={emptyState}
      />
    </>
  );
}
