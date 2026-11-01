"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { MapPin, Pencil, Plus, Power, PowerOff, Trash2 } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { parseAsInteger, parseAsString, useQueryStates } from "nuqs";
import { useCallback, useMemo, useState, useTransition, type ReactNode } from "react";
import { deletePickupPointsAction, loadPickupPointEditor, setPickupPointsActive } from "@/actions/admin/pickup-points";
import { PickupPointDrawer } from "@/components/admin/pickup/PickupPointDrawer";
import { PICKUP_POINTS_TABLE } from "@/components/admin/pickup/table-config";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { LocaleStatusChips } from "@/components/admin/translations/LocaleStatusChips";
import { Button } from "@/components/admin/ui/Button";
import { actionsColumn, type RowAction } from "@/components/admin/ui/data-table-columns";
import { DataTable, type BulkAction, type BulkActionResult } from "@/components/admin/ui/DataTable";
import { Spinner } from "@/components/admin/ui/Spinner";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import { useRouter } from "@/i18n/navigation";
import type { AdminPickupPointRow, PickupPointEditorData } from "@/lib/admin/pickup-points";
import { PickupStatusTabs } from "@/components/admin/pickup/PickupStatusTabs";

export interface PickupPointsTableProps {
  rows: AdminPickupPointRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  /** Editor data of `?edit=` (deep link from the Translations page), loaded by the page. */
  initialEditor: PickupPointEditorData | null;
  /** `?new=1`: open an empty editor. */
  initialNew: boolean;
  emptyState?: ReactNode;
  /** Active / inactive points matching the search (status tabs). */
  counts: { active: number; inactive: number };
}

type EditorState = { mode: "new" } | { mode: "edit"; id: number; data: PickupPointEditorData | null };

const editorParsers = {
  edit: parseAsInteger.withOptions({ shallow: true, history: "replace", scroll: false }),
  new: parseAsString.withOptions({ shallow: true, history: "replace", scroll: false }),
};

/** Formats one WGS 84 coordinate with up to 6 decimals in Latin digits. */
const coordinate = (format: ReturnType<typeof useFormatter>, value: number) => format.number(value, { maximumFractionDigits: 6, numberingSystem: "latn" });

/**
 * Pickup points table (ADMIN): name, address, opening hours, coordinates, order count,
 * active state and per-language status; row menu + bulk activate / deactivate / delete;
 * the editor drawer for `?edit={id}` / `?new=1`.
 */
export function PickupPointsTable({ rows, total, page, pageSize, pageCount, initialEditor, initialNew, emptyState, counts }: PickupPointsTableProps) {
  const t = useTranslations("admin.pickupPoints");
  const tCommon = useTranslations("admin.common");
  const format = useFormatter();
  const router = useRouter();
  const notify = useAdminToast();
  const [, startTransition] = useTransition();
  const [, setEditorParams] = useQueryStates(editorParsers);
  const [editor, setEditor] = useState<EditorState | null>(
    initialEditor ? { mode: "edit", id: initialEditor.id, data: initialEditor } : initialNew ? { mode: "new" } : null,
  );

  const refresh = useCallback(() => startTransition(() => router.refresh()), [router]);

  const openNew = useCallback(() => {
    setEditor({ mode: "new" });
    void setEditorParams({ new: "1", edit: null });
  }, [setEditorParams]);

  const openEdit = useCallback(
    async (id: number) => {
      setEditor({ mode: "edit", id, data: null });
      void setEditorParams({ edit: id, new: null });
      try {
        const result = await loadPickupPointEditor({ id });
        if (!result.ok) {
          notify.actionError(result.error);
          setEditor(null);
          void setEditorParams({ edit: null, new: null });
          return;
        }
        setEditor((current) => (current?.mode === "edit" && current.id === id ? { ...current, data: result.point } : current));
      } catch {
        notify.actionError("unknown");
        setEditor(null);
        void setEditorParams({ edit: null, new: null });
      }
    },
    [notify, setEditorParams],
  );

  const closeEditor = useCallback(() => {
    setEditor(null);
    void setEditorParams({ edit: null, new: null });
  }, [setEditorParams]);

  const setActive = useCallback(
    async (row: AdminPickupPointRow, active: boolean) => {
      try {
        const result = await setPickupPointsActive({ ids: [row.id], active });
        if (notify.result(result, active ? t("toast.activated") : t("toast.deactivated"))) refresh();
      } catch {
        notify.actionError("unknown");
      }
    },
    [notify, refresh, t],
  );

  const deleteOne = useCallback(
    async (row: AdminPickupPointRow) => {
      try {
        const result = await deletePickupPointsAction({ ids: [row.id] });
        if (result.ok) {
          notify.success(t("toast.deleted"));
          refresh();
        } else if (result.error === "in_use" && "inUse" in result) notify.error(t("inUse", { count: result.inUse }));
        else notify.actionError(result.error);
      } catch {
        notify.actionError("unknown");
      }
    },
    [notify, refresh, t],
  );

  const nameOf = useCallback((row: AdminPickupPointRow) => row.name || t("untitled", { id: row.id }), [t]);

  // The status filter is PickupStatusTabs (default "active"), not a DataTable select.

  const columns = useMemo<ColumnDef<AdminPickupPointRow, unknown>[]>(() => {
    const actionsFor = (row: AdminPickupPointRow): RowAction[] => [
      { label: t("actions.edit"), icon: Pencil, onSelect: () => openEdit(row.id) },
      row.isActive
        ? { label: t("actions.deactivate"), icon: PowerOff, onSelect: () => setActive(row, false) }
        : { label: t("actions.activate"), icon: Power, onSelect: () => setActive(row, true) },
      {
        label: t("actions.delete"),
        icon: Trash2,
        destructive: true,
        confirm: { title: t("confirm.deleteTitle"), description: t("confirm.deleteText"), confirmLabel: t("actions.delete"), destructive: true },
        onSelect: () => deleteOne(row),
      },
    ];
    return [
      {
        id: "name",
        header: t("columns.name"),
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => void openEdit(row.original.id)}
            className="block min-w-40 max-w-60 rounded-xs text-start hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            <span lang={row.original.name ? row.original.textLocale : undefined} className="line-clamp-2 font-medium wrap-break-word">
              {nameOf(row.original)}
            </span>
            <span className="text-xs font-normal text-muted-foreground tabular-nums">#{row.original.id}</span>
          </button>
        ),
        meta: { rowHeader: true, sortable: true },
      },
      {
        id: "address",
        header: t("columns.address"),
        cell: ({ row }) => (
          <div className="min-w-48 max-w-72">
            <p lang={row.original.textLocale} className="text-sm wrap-break-word">
              {row.original.address}
            </p>
            <p lang={row.original.textLocale} className="mt-0.5 text-xs text-muted-foreground wrap-break-word">
              {row.original.hours}
            </p>
          </div>
        ),
      },
      {
        id: "coordinates",
        header: t("columns.coordinates"),
        cell: ({ row }) => {
          const { lat, lng } = row.original;
          if (lat === null || lng === null) return <span className="text-xs text-muted-foreground">{t("noCoordinates")}</span>;
          return (
            <a
              href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`}
              target="_blank"
              rel="noopener noreferrer"
              title={t("actions.openMap")}
              className="inline-flex items-center gap-1 text-xs whitespace-nowrap text-brand-700 tabular-nums hover:underline focus-visible:outline-2 focus-visible:outline-brand-700"
            >
              <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
              <span dir="ltr">
                {coordinate(format, lat)}, {coordinate(format, lng)}
              </span>
              <span className="sr-only">{t("actions.openMap")}</span>
            </a>
          );
        },
      },
      {
        id: "orders",
        header: t("columns.orders"),
        cell: ({ row }) => <span className="tabular-nums">{format.number(row.original.ordersCount)}</span>,
        meta: { sortable: true, sortDescFirst: true, align: "end" },
      },
      {
        id: "status",
        header: t("columns.status"),
        cell: ({ row }) => <StatusBadge tone={row.original.isActive ? "success" : "neutral"}>{row.original.isActive ? tCommon("active") : tCommon("inactive")}</StatusBadge>,
      },
      {
        id: "languages",
        header: t("columns.languages"),
        cell: ({ row }) => (
          <div className="min-w-52">
            <LocaleStatusChips statuses={row.original.statuses} />
          </div>
        ),
      },
      actionsColumn<AdminPickupPointRow>(actionsFor, { getRowLabel: nameOf }),
    ];
  }, [t, tCommon, format, openEdit, setActive, deleteOne, nameOf]);

  const bulkActions = useMemo<BulkAction[]>(() => {
    const ids = (list: string[]) => list.map(Number);
    const activeResult = async (list: string[], active: boolean): Promise<BulkActionResult> => {
      const result = await setPickupPointsActive({ ids: ids(list), active });
      return result.ok ? { ok: true, message: t(active ? "bulk.activated" : "bulk.deactivated", { count: result.updated }) } : { ok: false, error: result.error };
    };
    return [
      { id: "activate", label: t("actions.activate"), icon: Power, onRun: (list) => activeResult(list, true) },
      { id: "deactivate", label: t("actions.deactivate"), icon: PowerOff, onRun: (list) => activeResult(list, false) },
      {
        id: "delete",
        label: t("actions.delete"),
        icon: Trash2,
        destructive: true,
        confirm: { description: t("confirm.deleteText") },
        onRun: async (list) => {
          const result = await deletePickupPointsAction({ ids: ids(list) });
          if (result.ok) return { ok: true, message: t("bulk.deleted", { count: result.deleted }) };
          if (result.error === "in_use" && "inUse" in result) return { ok: false, error: "in_use", message: t("inUse", { count: result.inUse }) };
          return { ok: false, error: result.error };
        },
      },
    ];
  }, [t]);

  return (
    <>
      <div className="mb-3">
        <PickupStatusTabs counts={counts} />
      </div>
      <DataTable
        config={PICKUP_POINTS_TABLE}
        columns={columns}
        rows={rows}
        total={total}
        page={page}
        pageSize={pageSize}
        pageCount={pageCount}
        getRowId={(row) => String(row.id)}
        getRowLabel={nameOf}
        searchPlaceholder={t("searchPlaceholder")}
        bulkActions={bulkActions}
        emptyState={emptyState}
        caption={t("caption")}
        toolbar={
          <Button variant="primary" icon={Plus} onClick={openNew}>
            {t("add")}
          </Button>
        }
      />
      {editor?.mode === "edit" && editor.data === null && (
        <div role="status" className="fixed inset-x-0 bottom-4 z-[60] mx-auto flex w-fit items-center gap-2 rounded-md border border-border bg-surface px-4 py-2 text-sm shadow-lg">
          <Spinner className="size-4" />
          {t("editor.loading")}
        </div>
      )}
      {editor && (editor.mode === "new" || editor.data !== null) && (
        <PickupPointDrawer
          key={editor.mode === "new" ? "new" : `edit-${editor.id}`}
          data={editor.mode === "edit" ? editor.data : null}
          onClose={closeEditor}
          onCreated={(data) => {
            // Stay in the drawer, now editing the created point (same component instance).
            void setEditorParams({ edit: data.id, new: null });
            refresh();
          }}
          onSaved={refresh}
          onDeleted={() => {
            closeEditor();
            refresh();
          }}
        />
      )}
    </>
  );
}
