"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Pencil, Plus, Tags, Trash2 } from "lucide-react";
import Image from "next/image";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { parseAsInteger, useQueryStates } from "nuqs";
import { useCallback, useMemo } from "react";
import { deleteBrandAction } from "@/actions/admin/catalog";
import { BrandEditorDrawer, type BrandEditorTarget } from "@/components/admin/catalog/BrandEditorDrawer";
import { BRANDS_TABLE, TRANSLATION_FILTER_VALUES } from "@/components/admin/catalog/table-config";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { LocaleStatusChips } from "@/components/admin/translations/LocaleStatusChips";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { actionsColumn } from "@/components/admin/ui/data-table-columns";
import { DataTable } from "@/components/admin/ui/DataTable";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { useRouter } from "@/i18n/navigation";
import type { AdminBrandRow } from "@/lib/admin/catalog";
import type { FilterDef, FilterKey } from "@/lib/admin/table-params";

function Logo({ row }: { row: AdminBrandRow }) {
  const src = row.thumbUrl ?? row.logoUrl;
  if (src) {
    return <Image src={src} alt="" width={40} height={40} unoptimized={Boolean(row.thumbUrl) || !/^https:\/\/picsum\.photos\//.test(src)} className="size-10 shrink-0 rounded-xs border border-border bg-white object-contain" />;
  }
  return (
    <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-xs border border-border bg-surface-muted text-sm font-semibold text-muted-foreground uppercase">
      {row.name.slice(0, 2)}
    </span>
  );
}

/**
 * /admin/brands table (server-driven DataTable) with the editor drawer (?edit={id},
 * ?new=1). Deleting is refused while products use the brand.
 */
export function BrandsTable({ rows, total, page, pageSize, pageCount, catalogEmpty }: { rows: AdminBrandRow[]; total: number; page: number; pageSize: number; pageCount: number; catalogEmpty: boolean }) {
  const t = useTranslations("admin.brands");
  const format = useFormatter();
  const locale = useLocale();
  const router = useRouter();
  const notify = useAdminToast();
  const { confirm, dialog } = useConfirm();

  const [query, setQuery] = useQueryStates({ edit: parseAsInteger, new: parseAsInteger }, { history: "replace", shallow: true, scroll: false });
  const target: BrandEditorTarget | null = query.edit !== null ? { kind: "edit", id: query.edit } : query.new === 1 ? { kind: "new" } : null;
  const openEditor = useCallback((id: number) => void setQuery({ edit: id, new: null }), [setQuery]);
  const openNew = useCallback(() => void setQuery({ edit: null, new: 1 }), [setQuery]);
  const closeEditor = useCallback(() => void setQuery({ edit: null, new: null }), [setQuery]);

  const requestDelete = useCallback(
    async (brand: { id: number; name: string; products: number }) => {
      if (brand.products > 0) {
        notify.error(t("delete.blocked", { name: brand.name, count: brand.products }));
        return;
      }
      const ok = await confirm({ title: t("delete.title", { name: brand.name }), description: t("delete.description"), destructive: true });
      if (!ok) return;
      const result = await deleteBrandAction({ id: brand.id });
      if (!result.ok) {
        if (result.error === "in_use") notify.error(t("delete.blocked", { name: brand.name, count: result.usage?.products ?? 1 }));
        else notify.actionError(result.error);
        return;
      }
      notify.success(t("delete.done", { name: brand.name }));
      if (query.edit === brand.id) closeEditor();
      router.refresh();
    },
    [closeEditor, confirm, notify, query.edit, router, t],
  );

  const columns = useMemo<ColumnDef<AdminBrandRow, unknown>[]>(
    () => [
      {
        id: "logo",
        header: t("columns.logo"),
        meta: { headerClassName: "w-14" },
        cell: ({ row }) => <Logo row={row.original} />,
      },
      {
        id: "name",
        header: t("columns.name"),
        meta: { sortable: true, rowHeader: true },
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => openEditor(row.original.id)}
            lang={row.original.nameLocale ?? undefined}
            className="max-w-64 truncate rounded-xs text-start font-medium hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {row.original.name}
          </button>
        ),
      },
      {
        id: "slug",
        header: t("columns.slug"),
        meta: { sortable: true },
        cell: ({ row }) => (
          <code dir="ltr" className="text-xs text-muted-foreground">
            {row.original.slug}
          </code>
        ),
      },
      {
        id: "products",
        header: t("columns.products"),
        meta: { sortable: true, sortDescFirst: true, align: "end" },
        cell: ({ row }) => <span className="tabular-nums">{format.number(row.original.products)}</span>,
      },
      {
        id: "translations",
        header: t("columns.translations"),
        meta: { cellClassName: "min-w-56" },
        cell: ({ row }) => <LocaleStatusChips statuses={row.original.statuses} />,
      },
      {
        id: "createdAt",
        header: t("columns.created"),
        meta: { sortable: true, sortDescFirst: true },
        cell: ({ row }) => <span className="whitespace-nowrap text-muted-foreground">{format.dateTime(new Date(row.original.createdAt), { dateStyle: "medium" })}</span>,
      },
      actionsColumn<AdminBrandRow>(
        (row) => [
          { label: t("actions.edit"), icon: Pencil, onSelect: () => openEditor(row.id) },
          { label: t("actions.view"), icon: ExternalLink, onSelect: () => void window.open(`/${locale}/brand/${row.slug}`, "_blank", "noopener,noreferrer") },
          { label: t("actions.delete"), icon: Trash2, destructive: true, onSelect: () => requestDelete({ id: row.id, name: row.name, products: row.products }) },
        ],
        { getRowLabel: (row) => row.name },
      ),
    ],
    [format, locale, openEditor, requestDelete, t],
  );

  const filters: FilterDef<FilterKey<typeof BRANDS_TABLE>>[] = [
    { id: "translation", type: "select", label: t("filters.translation"), options: TRANSLATION_FILTER_VALUES.map((value) => ({ value, label: t(`translationFilter.${value}`) })) },
    { id: "hasProducts", type: "boolean", label: t("filters.hasProducts") },
  ];

  return (
    <>
      <DataTable
        config={BRANDS_TABLE}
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
              icon={Tags}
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
        <BrandEditorDrawer
          target={target}
          onClose={closeEditor}
          onSaved={(id, created) => {
            if (created) openEditor(id);
            router.refresh();
          }}
          onDelete={(brand) => void requestDelete(brand)}
          onChanged={() => router.refresh()}
        />
      )}
      {dialog}
    </>
  );
}
