"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { useTranslations } from "next-intl";
import { useMemo, type ReactNode } from "react";
import { DataTable } from "@/components/admin/ui/DataTable";
import type { FilterDef, FilterKey } from "@/lib/admin/table-params";
import { AUDIT_TABLE, type AdminLogRow, type AuditTableConfig } from "./audit-shared";
import { AuditActionLabel, AuditActor, AuditDiff, AuditEntityRef, AuditTime } from "./AuditParts";

export interface AuditTableProps {
  rows: AdminLogRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  filters: FilterDef<FilterKey<AuditTableConfig>>[];
  /** Admins: actor names link to the account page. */
  linkActors: boolean;
  emptyState?: ReactNode;
}

/**
 * The audit log table: when + who (role at the time), action + entity (linked to its
 * admin page while it exists) and the before → after changes. Filters, search and
 * paging live in the URL (DataTable); the server applies the seller rule.
 */
export function AuditTable({ rows, total, page, pageSize, pageCount, filters, linkActors, emptyState }: AuditTableProps) {
  const t = useTranslations("admin.audit");

  const columns = useMemo<ColumnDef<AdminLogRow, unknown>[]>(
    () => [
      {
        id: "createdAt",
        header: t("columns.when"),
        meta: { sortable: true, sortDescFirst: true, rowHeader: true, cellClassName: "min-w-0 align-top md:min-w-36 md:max-w-56" },
        cell: ({ row }) => (
          <div className="flex min-w-0 flex-col gap-1">
            <span className="text-sm">
              <AuditTime iso={row.original.createdAt} />
            </span>
            <span className="text-xs">
              <AuditActor row={row.original} linkToAccount={linkActors} />
            </span>
            {/* Phones: one column per entry (action, entity and changes stacked under who / when). */}
            <div className="mt-1 flex min-w-0 flex-col gap-2 border-t border-border pt-2 md:hidden">
              <div className="flex min-w-0 flex-col gap-1 text-sm">
                <AuditActionLabel action={row.original.action} />
                <span className="text-xs">
                  <AuditEntityRef row={row.original} />
                </span>
              </div>
              <AuditDiff before={row.original.before} after={row.original.after} />
            </div>
          </div>
        ),
      },
      {
        id: "action",
        header: t("columns.action"),
        meta: { headerClassName: "hidden md:table-cell", cellClassName: "hidden min-w-40 max-w-64 align-top md:table-cell" },
        cell: ({ row }) => (
          <div className="flex min-w-0 flex-col gap-1 text-sm">
            <AuditActionLabel action={row.original.action} />
            <span className="text-xs">
              <AuditEntityRef row={row.original} />
            </span>
          </div>
        ),
      },
      {
        id: "changes",
        header: t("columns.changes"),
        meta: { headerClassName: "hidden md:table-cell", cellClassName: "hidden min-w-56 max-w-xl align-top md:table-cell" },
        cell: ({ row }) => <AuditDiff before={row.original.before} after={row.original.after} />,
      },
    ],
    [t, linkActors],
  );

  return (
    <DataTable
      config={AUDIT_TABLE}
      columns={columns}
      rows={rows}
      total={total}
      page={page}
      pageSize={pageSize}
      pageCount={pageCount}
      getRowId={(row) => String(row.id)}
      filters={filters}
      searchPlaceholder={t("searchPlaceholder")}
      emptyState={emptyState}
      caption={t("tableCaption")}
    />
  );
}
