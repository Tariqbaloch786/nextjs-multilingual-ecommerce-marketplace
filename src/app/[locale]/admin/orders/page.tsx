import { PackageOpen, UserRound, X } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { OrdersTable } from "@/components/admin/orders/OrdersTable";
import { ORDERS_TABLE, type OrdersTableConfig } from "@/components/admin/orders/table-config";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { isAdmin, requireStaffPage } from "@/lib/admin/access";
import { getCustomerContact } from "@/lib/admin/customers";
import { listAdminOrders } from "@/lib/admin/orders";
import { hasActiveFilters, parseTableParams, type FilterDef, type FilterKey } from "@/lib/admin/table-params";
import { DELIVERY_METHODS, ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } from "@/lib/order-types";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "admin.orders" });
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

/** The current query without `key` (and without `page`, so the list starts over). */
function queryWithout(raw: Record<string, string | string[] | undefined>, key: string): string {
  const rest: Record<string, string | string[] | undefined> = {};
  for (const [name, value] of Object.entries(raw)) if (name !== key && name !== "page") rest[name] = value;
  return queryOf(rest);
}

/**
 * /admin/orders — every order (admins) or the orders containing the seller's
 * products (sellers: only their lines' count and subtotal, no contact details),
 * with status / payment / delivery / date filters, search and sorting.
 */
export default async function AdminOrdersPage({ params, searchParams }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const raw = await searchParams;
  const user = await requireStaffPage(locale, `/admin/orders${queryOf(raw)}`);

  const tableParams = parseTableParams(raw, ORDERS_TABLE);
  const [list, t, tStatus, tPayment, tMethod, tDelivery] = await Promise.all([
    listAdminOrders(user, tableParams),
    getTranslations("admin.orders"),
    getTranslations("orderStatus"),
    getTranslations("paymentStatus"),
    getTranslations("paymentMethod"),
    getTranslations("deliveryMethod"),
  ]);
  const admin = isAdmin(user);
  // ?customer=<id> (from the customer page): admins only, shown as a removable chip.
  const customer = admin && tableParams.filters.customer !== null ? await getCustomerContact(tableParams.filters.customer) : null;

  const filters: FilterDef<FilterKey<OrdersTableConfig>>[] = [
    { id: "status", type: "multiSelect", label: t("filters.status"), options: ORDER_STATUSES.map((value) => ({ value, label: tStatus(value) })), searchable: false },
    {
      id: "paymentStatus",
      type: "multiSelect",
      label: t("filters.paymentStatus"),
      options: PAYMENT_STATUSES.map((value) => ({ value, label: tPayment(value) })),
      searchable: false,
    },
    { id: "paymentMethod", type: "select", label: t("filters.paymentMethod"), options: PAYMENT_METHODS.map((value) => ({ value, label: tMethod(value) })) },
    { id: "delivery", type: "select", label: t("filters.delivery"), options: DELIVERY_METHODS.map((value) => ({ value, label: tDelivery(value) })) },
    { id: "created", type: "dateRange", label: t("filters.created") },
  ];

  const emptyState = hasActiveFilters(tableParams) ? undefined : (
    <EmptyState icon={PackageOpen} title={t("empty.title")} description={admin ? t("empty.description") : t("empty.sellerDescription")} />
  );

  return (
    <>
      <PageHeader title={t("title")} description={admin ? t("description") : t("sellerDescription")} breadcrumbs={[{ label: t("title") }]} />
      {admin && tableParams.filters.customer !== null && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="inline-flex max-w-full min-w-0 items-center gap-2 rounded-full border border-brand-200 bg-brand-50 py-1 ps-3 pe-1 text-brand-900">
            <UserRound aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 truncate">
              {customer
                ? t("customerFilter.label", { name: customer.name ?? customer.email ?? customer.phone ?? t("customerFilter.idLabel", { id: customer.id }) })
                : t("customerFilter.missing")}
            </span>
            <Link
              href={`/admin/orders${queryWithout(raw, "customer")}`}
              aria-label={t("customerFilter.clear")}
              title={t("customerFilter.clear")}
              className="flex size-7 shrink-0 items-center justify-center rounded-full hover:bg-brand-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            >
              <X aria-hidden="true" className="size-4" />
            </Link>
          </span>
          {customer && (
            <Link href={`/admin/customers/${customer.id}`} className="rounded-xs font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
              {t("customerFilter.open")}
            </Link>
          )}
        </div>
      )}
      <OrdersTable
        rows={list.rows}
        total={list.total}
        page={list.page}
        pageSize={tableParams.pageSize}
        pageCount={list.pageCount}
        view={admin ? "admin" : "seller"}
        filters={filters}
        emptyState={emptyState}
      />
    </>
  );
}
