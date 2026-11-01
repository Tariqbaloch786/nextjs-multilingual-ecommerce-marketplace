"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Package } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useMemo, type ReactNode } from "react";
import { AccountStateBadge, RoleBadge } from "@/components/admin/customers/RoleBadge";
import { CUSTOMERS_TABLE, type CustomersTableConfig } from "@/components/admin/customers/table-config";
import { adminRoutes } from "@/components/admin/shell/nav";
import { actionsColumn } from "@/components/admin/ui/data-table-columns";
import { DataTable } from "@/components/admin/ui/DataTable";
import { Link } from "@/i18n/navigation";
import type { AdminCustomerRow } from "@/lib/admin/customers";
import type { FilterDef, FilterKey } from "@/lib/admin/table-params";

export interface CustomersTableProps {
  rows: AdminCustomerRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** Currency of the "spent" amounts. */
  currency: string;
  filters: FilterDef<FilterKey<CustomersTableConfig>>[];
  emptyState?: ReactNode;
}

/**
 * Every account of the store (ADMIN only): name (link to the customer page),
 * email, phone, role, orders, money spent (non-cancelled orders), joined and
 * account state. Paging, sorting, search and filters live in the URL.
 */
export function CustomersTable({ rows, total, page, pageSize, pageCount, currency, filters, emptyState }: CustomersTableProps) {
  const t = useTranslations("admin.customers");
  const tShell = useTranslations("admin.shell");
  const format = useFormatter();
  const label = useCallback((row: AdminCustomerRow) => row.name ?? row.email ?? row.phone ?? t("idLabel", { id: row.id }), [t]);

  const columns = useMemo<ColumnDef<AdminCustomerRow, unknown>[]>(
    () => [
      {
        id: "name",
        header: t("columns.name"),
        meta: { rowHeader: true, cellClassName: "min-w-40 max-w-60" },
        cell: ({ row }) => (
          <Link
            href={adminRoutes.customer(row.original.id)}
            className="block truncate rounded-xs font-semibold text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {row.original.name ?? <span className="font-normal text-muted-foreground italic">{tShell("unnamed")}</span>}
          </Link>
        ),
      },
      {
        id: "email",
        header: t("columns.email"),
        meta: { cellClassName: "max-w-60" },
        cell: ({ row }) => <span className="block truncate">{row.original.email ?? "—"}</span>,
      },
      {
        id: "phone",
        header: t("columns.phone"),
        meta: { cellClassName: "whitespace-nowrap" },
        cell: ({ row }) => (row.original.phone ? <span dir="ltr">{row.original.phone}</span> : "—"),
      },
      { id: "role", header: t("columns.role"), cell: ({ row }) => <RoleBadge role={row.original.role} /> },
      {
        id: "orders",
        header: t("columns.orders"),
        meta: { sortable: true, sortDescFirst: true, align: "end", cellClassName: "tabular-nums" },
        cell: ({ row }) => format.number(row.original.ordersCount),
      },
      {
        id: "spent",
        header: t("columns.spent"),
        meta: { sortable: true, sortDescFirst: true, align: "end", cellClassName: "whitespace-nowrap font-semibold tabular-nums" },
        cell: ({ row }) => format.number(row.original.spent, { style: "currency", currency }),
      },
      {
        id: "createdAt",
        header: t("columns.joined"),
        meta: { sortable: true, sortDescFirst: true, cellClassName: "whitespace-nowrap text-muted-foreground" },
        cell: ({ row }) => <time dateTime={row.original.createdAt}>{format.dateTime(new Date(row.original.createdAt), { dateStyle: "medium" })}</time>,
      },
      { id: "state", header: t("columns.state"), cell: ({ row }) => <AccountStateBadge blocked={row.original.isBlocked} /> },
      actionsColumn<AdminCustomerRow>(
        (row) => [
          { label: t("rowActions.open"), icon: ExternalLink, href: adminRoutes.customer(row.id) },
          ...(row.ordersCount > 0 ? [{ label: t("rowActions.orders"), icon: Package, href: `/admin/orders?customer=${row.id}` }] : []),
        ],
        { getRowLabel: label },
      ),
    ],
    [t, tShell, format, currency, label],
  );

  return (
    <DataTable
      config={CUSTOMERS_TABLE}
      columns={columns}
      rows={rows}
      total={total}
      page={page}
      pageSize={pageSize}
      pageCount={pageCount}
      getRowId={(row) => String(row.id)}
      getRowLabel={label}
      filters={filters}
      searchPlaceholder={t("searchPlaceholder")}
      emptyState={emptyState}
      caption={t("tableCaption")}
      rowClassName={(row) => (row.isBlocked ? "bg-red-50/40" : undefined)}
    />
  );
}
