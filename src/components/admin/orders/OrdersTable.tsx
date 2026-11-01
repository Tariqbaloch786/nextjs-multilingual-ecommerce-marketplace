"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Printer } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useMemo, type ReactNode } from "react";
import { ORDERS_TABLE, type OrdersTableConfig } from "@/components/admin/orders/table-config";
import { adminRoutes } from "@/components/admin/shell/nav";
import { actionsColumn } from "@/components/admin/ui/data-table-columns";
import { DataTable } from "@/components/admin/ui/DataTable";
import { paymentDisplayStatus } from "@/components/orders/order-display";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/orders/OrderStatusBadge";
import { Link } from "@/i18n/navigation";
import type { AdminOrderRow } from "@/lib/admin/orders";
import type { FilterDef, FilterKey } from "@/lib/admin/table-params";
import { BASE_DISPLAY_CURRENCY, formatMoney } from "@/lib/money";

export interface OrdersTableProps {
  rows: AdminOrderRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** "seller": amounts and item counts are the seller's own lines; no contact details. */
  view: "admin" | "seller";
  filters: FilterDef<FilterKey<OrdersTableConfig>>[];
  emptyState?: ReactNode;
}

/**
 * The admin orders list: number (link to the order page), date, customer,
 * items, total (sellers: their items' subtotal) in the order's currency with
 * its USD equivalent below when it is not USD, payment, delivery and status;
 * row menu with "Open" and "Print invoice". Paging, sorting, search and
 * filters live in the URL (ORDERS_TABLE) and are applied by the server page.
 */
export function OrdersTable({ rows, total, page, pageSize, pageCount, view, filters, emptyState }: OrdersTableProps) {
  const t = useTranslations("admin.orders");
  const tMethod = useTranslations("paymentMethod");
  const tDelivery = useTranslations("deliveryMethod");
  const format = useFormatter();
  const locale = useLocale();

  const columns = useMemo<ColumnDef<AdminOrderRow, unknown>[]>(
    () => [
      {
        id: "number",
        header: t("columns.number"),
        meta: { rowHeader: true, cellClassName: "whitespace-nowrap" },
        cell: ({ row }) => (
          <Link
            href={adminRoutes.order(row.original.number)}
            className="rounded-xs font-semibold text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {row.original.number}
          </Link>
        ),
      },
      {
        id: "createdAt",
        header: t("columns.date"),
        meta: { sortable: true, sortDescFirst: true, cellClassName: "whitespace-nowrap text-muted-foreground" },
        cell: ({ row }) => (
          <time dateTime={row.original.createdAt}>{format.dateTime(new Date(row.original.createdAt), { dateStyle: "medium", timeStyle: "short" })}</time>
        ),
      },
      {
        id: "customer",
        header: t("columns.customer"),
        meta: { cellClassName: "min-w-48 max-w-64" },
        cell: ({ row }) => {
          const order = row.original;
          const contact = [order.email, order.phone].filter((value): value is string => Boolean(value));
          return (
            <div className="min-w-0">
              <p className="truncate font-medium">{order.recipientName}</p>
              {order.accountName && order.accountName !== order.recipientName && (
                <p className="truncate text-xs text-muted-foreground">{t("accountName", { name: order.accountName })}</p>
              )}
              {contact.map((value) => (
                <p key={value} dir="ltr" className="truncate text-start text-xs text-muted-foreground">
                  {value}
                </p>
              ))}
            </div>
          );
        },
      },
      {
        id: "items",
        header: t("columns.items"),
        meta: { align: "end", cellClassName: "whitespace-nowrap" },
        cell: ({ row }) => t("itemsCount", { count: row.original.itemsCount }),
      },
      {
        id: "total",
        header: view === "seller" ? t("columns.yourItems") : t("columns.total"),
        meta: { sortable: true, sortDescFirst: true, align: "end", cellClassName: "whitespace-nowrap font-semibold" },
        cell: ({ row }) => {
          const order = row.original;
          return (
            <>
              {formatMoney(order.amount, order.displayCurrency, locale)}
              {order.amountUsd !== null && (
                <span className="block text-xs font-normal text-muted-foreground">
                  {t("usdEquivalent", { amount: formatMoney(order.amountUsd, BASE_DISPLAY_CURRENCY, locale) })}
                </span>
              )}
            </>
          );
        },
      },
      {
        id: "payment",
        header: t("columns.payment"),
        meta: { cellClassName: "min-w-36" },
        cell: ({ row }) => (
          <div className="flex flex-col items-start gap-1">
            <span className="text-xs text-muted-foreground">{tMethod(row.original.paymentMethod)}</span>
            <PaymentStatusBadge status={paymentDisplayStatus(row.original)} />
          </div>
        ),
      },
      {
        id: "delivery",
        header: t("columns.delivery"),
        meta: { cellClassName: "whitespace-nowrap" },
        cell: ({ row }) => tDelivery(row.original.deliveryMethod),
      },
      {
        id: "status",
        header: t("columns.status"),
        cell: ({ row }) => <OrderStatusBadge status={row.original.status} />,
      },
      actionsColumn<AdminOrderRow>(
        (order) => [
          { label: t("rowActions.open"), icon: ExternalLink, href: adminRoutes.order(order.number) },
          { label: t("rowActions.invoice"), icon: Printer, href: `${adminRoutes.order(order.number)}/invoice` },
        ],
        { getRowLabel: (order) => t("rowLabel", { number: order.number }) },
      ),
    ],
    [t, tMethod, tDelivery, format, locale, view],
  );

  return (
    <DataTable
      config={ORDERS_TABLE}
      columns={columns}
      rows={rows}
      total={total}
      page={page}
      pageSize={pageSize}
      pageCount={pageCount}
      getRowId={(row) => row.number}
      getRowLabel={(row) => t("rowLabel", { number: row.number })}
      filters={filters}
      searchPlaceholder={view === "seller" ? t("searchPlaceholderSeller") : t("searchPlaceholder")}
      emptyState={emptyState}
      caption={t("tableCaption")}
    />
  );
}
