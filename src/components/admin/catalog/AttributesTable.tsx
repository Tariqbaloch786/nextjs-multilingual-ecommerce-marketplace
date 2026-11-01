"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { ListTree, Pencil, Plus, Trash2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { parseAsInteger, useQueryStates } from "nuqs";
import { useCallback, useMemo } from "react";
import { deleteAttributeAction } from "@/actions/admin/catalog";
import { AttributeEditorDrawer, type AttributeEditorTarget } from "@/components/admin/catalog/AttributeEditorDrawer";
import { ATTRIBUTE_TYPES } from "@/components/admin/catalog/schemas";
import { ATTRIBUTES_TABLE, TRANSLATION_FILTER_VALUES } from "@/components/admin/catalog/table-config";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { LocaleStatusChips } from "@/components/admin/translations/LocaleStatusChips";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { actionsColumn } from "@/components/admin/ui/data-table-columns";
import { DataTable } from "@/components/admin/ui/DataTable";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import { useRouter } from "@/i18n/navigation";
import type { AdminAttributeRow } from "@/lib/admin/catalog";
import type { FilterDef, FilterKey } from "@/lib/admin/table-params";

interface DeleteRequest {
  id: number;
  name: string;
  system: boolean;
  /** What still uses it as far as the caller knows (null = unused); the server checks again. */
  usage: string | null;
}

/**
 * /admin/attributes table with the editor drawer (?edit={id}, ?new=1). System
 * attributes (color, size, storage, ram) cannot be deleted; others only while unused.
 */
export function AttributesTable({
  rows,
  total,
  page,
  pageSize,
  pageCount,
  catalogEmpty,
  nextSortOrder,
}: {
  rows: AdminAttributeRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  catalogEmpty: boolean;
  nextSortOrder: number;
}) {
  const t = useTranslations("admin.attributes");
  const format = useFormatter();
  const router = useRouter();
  const notify = useAdminToast();
  const { confirm, dialog } = useConfirm();

  const [query, setQuery] = useQueryStates({ edit: parseAsInteger, new: parseAsInteger }, { history: "replace", shallow: true, scroll: false });
  const target: AttributeEditorTarget | null = query.edit !== null ? { kind: "edit", id: query.edit } : query.new === 1 ? { kind: "new" } : null;
  const openEditor = useCallback((id: number) => void setQuery({ edit: id, new: null }), [setQuery]);
  const openNew = useCallback(() => void setQuery({ edit: null, new: 1 }), [setQuery]);
  const closeEditor = useCallback(() => void setQuery({ edit: null, new: null }), [setQuery]);

  const usageText = useCallback(
    (specs: number, variants: number) => {
      const parts = [specs > 0 ? t("usageDetails.productAttributes", { count: specs }) : null, variants > 0 ? t("usageDetails.variants", { count: variants }) : null].filter(
        (part): part is string => part !== null,
      );
      return parts.length === 2 ? t("usageDetails.and", { first: parts[0], second: parts[1] }) : (parts[0] ?? "");
    },
    [t],
  );

  const requestDelete = useCallback(
    async (attribute: DeleteRequest) => {
      if (attribute.system) {
        notify.error(t("delete.system", { name: attribute.name }));
        return;
      }
      if (attribute.usage) {
        notify.error(t("delete.blocked", { name: attribute.name, details: attribute.usage }));
        return;
      }
      const ok = await confirm({ title: t("delete.title", { name: attribute.name }), description: t("delete.description"), destructive: true });
      if (!ok) return;
      const result = await deleteAttributeAction({ id: attribute.id });
      if (!result.ok) {
        if (result.error === "in_use") notify.error(t("delete.blocked", { name: attribute.name, details: usageText(result.usage?.productAttributes ?? 0, result.usage?.variants ?? 0) }));
        else if (result.reason === "systemAttribute") notify.error(t("delete.system", { name: attribute.name }));
        else notify.actionError(result.error);
        return;
      }
      notify.success(t("delete.done", { name: attribute.name }));
      if (query.edit === attribute.id) closeEditor();
      router.refresh();
    },
    [closeEditor, confirm, notify, query.edit, router, t, usageText],
  );

  const columns = useMemo<ColumnDef<AdminAttributeRow, unknown>[]>(
    () => [
      {
        id: "name",
        header: t("columns.name"),
        meta: { sortable: true, rowHeader: true },
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => openEditor(row.original.id)}
            lang={row.original.nameLocale ?? undefined}
            className="max-w-56 truncate rounded-xs text-start font-medium hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {row.original.name}
          </button>
        ),
      },
      {
        id: "key",
        header: t("columns.key"),
        meta: { sortable: true },
        cell: ({ row }) => (
          <span className="flex items-center gap-2">
            <code dir="ltr" className="text-xs text-muted-foreground">
              {row.original.key}
            </code>
            {row.original.system && (
              <StatusBadge tone="brand" dot={false} title={t("systemHint")}>
                {t("system")}
              </StatusBadge>
            )}
          </span>
        ),
      },
      {
        id: "type",
        header: t("columns.type"),
        cell: ({ row }) => (
          <StatusBadge tone="neutral" dot={false}>
            {t(`types.${row.original.type}`)}
          </StatusBadge>
        ),
      },
      {
        id: "filterable",
        header: t("columns.filterable"),
        cell: ({ row }) =>
          row.original.filterable ? <StatusBadge tone="info">{t("filterable")}</StatusBadge> : <span className="text-muted-foreground" aria-hidden="true">–</span>,
      },
      {
        id: "values",
        header: t("columns.values"),
        meta: { sortable: true, sortDescFirst: true, align: "end" },
        cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{t("valueCount", { count: row.original.valueCount })}</span>,
      },
      {
        id: "usage",
        header: t("columns.usage"),
        meta: { sortable: true, sortDescFirst: true, align: "end" },
        cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{t("products", { count: row.original.productCount })}</span>,
      },
      {
        id: "translations",
        header: t("columns.translations"),
        meta: { cellClassName: "min-w-56" },
        cell: ({ row }) => <LocaleStatusChips statuses={row.original.statuses} />,
      },
      {
        id: "sortOrder",
        header: t("columns.sortOrder"),
        meta: { sortable: true, align: "end" },
        cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{format.number(row.original.sortOrder)}</span>,
      },
      actionsColumn<AdminAttributeRow>(
        (row) => [
          { label: t("actions.edit"), icon: Pencil, onSelect: () => openEditor(row.id) },
          {
            label: t("actions.delete"),
            icon: Trash2,
            destructive: true,
            disabled: row.system,
            onSelect: () => requestDelete({ id: row.id, name: row.name, system: row.system, usage: row.productCount > 0 ? t("products", { count: row.productCount }) : null }),
          },
        ],
        { getRowLabel: (row) => row.name },
      ),
    ],
    [format, openEditor, requestDelete, t],
  );

  const filters: FilterDef<FilterKey<typeof ATTRIBUTES_TABLE>>[] = [
    { id: "type", type: "multiSelect", label: t("filters.type"), options: ATTRIBUTE_TYPES.map((value) => ({ value, label: t(`types.${value}`) })) },
    { id: "filterable", type: "boolean", label: t("filters.filterable") },
    {
      id: "translation",
      type: "select",
      label: t("filters.translation"),
      options: TRANSLATION_FILTER_VALUES.map((value) => ({ value, label: t(`translationFilter.${value}`) })),
    },
  ];

  return (
    <>
      <DataTable
        config={ATTRIBUTES_TABLE}
        columns={columns}
        rows={rows}
        total={total}
        page={page}
        pageSize={pageSize}
        pageCount={pageCount}
        getRowId={(row) => String(row.id)}
        getRowLabel={(row) => row.name}
        filters={filters}
        searchPlaceholder={t("search")}
        caption={t("tableLabel")}
        rowClassName={(row) => (target?.kind === "edit" && target.id === row.id ? "bg-brand-50/60" : undefined)}
        emptyState={
          catalogEmpty ? (
            <EmptyState
              icon={ListTree}
              title={t("empty.title")}
              description={t("empty.description")}
              action={
                <Button variant="primary" icon={Plus} onClick={openNew}>
                  {t("add")}
                </Button>
              }
            />
          ) : undefined
        }
        toolbar={
          <Button variant="primary" icon={Plus} onClick={openNew}>
            {t("add")}
          </Button>
        }
      />
      {target && (
        <AttributeEditorDrawer
          target={target}
          nextSortOrder={nextSortOrder}
          onClose={closeEditor}
          onSaved={(id, created) => {
            if (created) openEditor(id);
            router.refresh();
          }}
          onDelete={(attribute) =>
            void requestDelete({
              id: attribute.id,
              name: attribute.name,
              system: attribute.system,
              usage: attribute.productAttributes > 0 || attribute.variants > 0 ? usageText(attribute.productAttributes, attribute.variants) : null,
            })
          }
          onChanged={() => router.refresh()}
        />
      )}
      {dialog}
    </>
  );
}
