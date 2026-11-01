"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { Pencil, Plus, Power, PowerOff, Trash2 } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { parseAsInteger, parseAsString, useQueryStates } from "nuqs";
import { useCallback, useMemo, useState, useTransition, type ReactNode } from "react";
import { deletePromosAction, loadPromo, setPromosActive } from "@/actions/admin/promos";
import { PROMO_STATUSES, PROMO_TYPES } from "@/components/admin/promos/promo-schema";
import { PROMO_STATUS_TONE } from "@/components/admin/promos/promo-ui";
import { PromoDrawer } from "@/components/admin/promos/PromoDrawer";
import { PROMOS_TABLE } from "@/components/admin/promos/table-config";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { actionsColumn, type RowAction } from "@/components/admin/ui/data-table-columns";
import { DataTable, type BulkAction, type BulkActionResult } from "@/components/admin/ui/DataTable";
import { Spinner } from "@/components/admin/ui/Spinner";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import type { CategoryTreeNode } from "@/components/admin/ui/tree-utils";
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import { useRouter } from "@/i18n/navigation";
import type { AdminPromoRow } from "@/lib/admin/promos";
import type { FilterDef, FilterKey } from "@/lib/admin/table-params";

export interface PromosTableProps {
  rows: AdminPromoRow[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  categoryTree: CategoryTreeNode[];
  /** Promo of `?edit=`, loaded by the page. */
  initialEditor: AdminPromoRow | null;
  /** `?new=1`: open an empty editor. */
  initialNew: boolean;
  emptyState?: ReactNode;
}

type EditorState = { mode: "new" } | { mode: "edit"; id: number; promo: AdminPromoRow | null };

const editorParsers = {
  edit: parseAsInteger.withOptions({ shallow: true, history: "replace", scroll: false }),
  new: parseAsString.withOptions({ shallow: true, history: "replace", scroll: false }),
};

/**
 * Promo codes table (ADMIN): code, type, discount, minimum, validity, usage, scope and
 * computed status; row menu + bulk activate / deactivate / delete; the editor drawer
 * for `?edit={id}` / `?new=1`.
 */
export function PromosTable({ rows, total, page, pageSize, pageCount, categoryTree, initialEditor, initialNew, emptyState }: PromosTableProps) {
  const t = useTranslations("admin.promos");
  const format = useFormatter();
  const locale = useLocale() as LocaleCode;
  const currency = getLocaleConfig(locale).currency;
  const router = useRouter();
  const notify = useAdminToast();
  const [, startTransition] = useTransition();
  const [, setEditorParams] = useQueryStates(editorParsers);
  const [editor, setEditor] = useState<EditorState | null>(
    initialEditor ? { mode: "edit", id: initialEditor.id, promo: initialEditor } : initialNew ? { mode: "new" } : null,
  );

  const refresh = useCallback(() => startTransition(() => router.refresh()), [router]);

  const openNew = useCallback(() => {
    setEditor({ mode: "new" });
    void setEditorParams({ new: "1", edit: null });
  }, [setEditorParams]);

  const openEdit = useCallback(
    async (row: AdminPromoRow) => {
      // The row has every field; reload anyway so the editor never starts from a stale page.
      setEditor({ mode: "edit", id: row.id, promo: null });
      void setEditorParams({ edit: row.id, new: null });
      try {
        const result = await loadPromo({ id: row.id, locale });
        if (!result.ok) {
          notify.actionError(result.error);
          setEditor(null);
          void setEditorParams({ edit: null, new: null });
          return;
        }
        setEditor((current) => (current?.mode === "edit" && current.id === row.id ? { ...current, promo: result.promo } : current));
      } catch {
        notify.actionError("unknown");
        setEditor(null);
        void setEditorParams({ edit: null, new: null });
      }
    },
    [locale, notify, setEditorParams],
  );

  const closeEditor = useCallback(() => {
    setEditor(null);
    void setEditorParams({ edit: null, new: null });
  }, [setEditorParams]);

  const setActive = useCallback(
    async (row: AdminPromoRow, active: boolean) => {
      try {
        const result = await setPromosActive({ ids: [row.id], active });
        if (notify.result(result, active ? t("toast.activated") : t("toast.deactivated"))) refresh();
      } catch {
        notify.actionError("unknown");
      }
    },
    [notify, refresh, t],
  );

  const deleteOne = useCallback(
    async (row: AdminPromoRow) => {
      try {
        const result = await deletePromosAction({ ids: [row.id] });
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

  const filters = useMemo<FilterDef<FilterKey<typeof PROMOS_TABLE>>[]>(
    () => [
      { id: "type", type: "multiSelect", label: t("filters.type"), options: PROMO_TYPES.map((value) => ({ value, label: t(`type.${value}`) })) },
      { id: "status", type: "select", label: t("filters.status"), options: PROMO_STATUSES.map((value) => ({ value, label: t(`status.${value}`) })) },
    ],
    [t],
  );

  const columns = useMemo<ColumnDef<AdminPromoRow, unknown>[]>(() => {
    const money = (value: number) => format.number(value, { style: "currency", currency });
    const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium" });
    // Delete stays offered for used codes: the server refuses with in_use and the toast suggests deactivating.
    const actionsFor = (row: AdminPromoRow): RowAction[] => {
      return [
        { label: t("actions.edit"), icon: Pencil, onSelect: () => openEdit(row) },
        row.isActive
          ? { label: t("actions.deactivate"), icon: PowerOff, onSelect: () => setActive(row, false) }
          : { label: t("actions.activate"), icon: Power, onSelect: () => setActive(row, true) },
        {
          label: t("actions.delete"),
          icon: Trash2,
          destructive: true,
          confirm: { title: t("confirm.deleteTitle", { code: row.code }), description: t("confirm.deleteText"), confirmLabel: t("actions.delete"), destructive: true },
          onSelect: () => deleteOne(row),
        },
      ];
    };
    return [
      {
        id: "code",
        header: t("columns.code"),
        cell: ({ row }) => (
          <button
            type="button"
            onClick={() => void openEdit(row.original)}
            dir="ltr"
            className="rounded-xs font-mono text-sm font-semibold whitespace-nowrap hover:text-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {row.original.code}
          </button>
        ),
        meta: { rowHeader: true, sortable: true },
      },
      {
        id: "type",
        header: t("columns.type"),
        cell: ({ row }) => <span className="whitespace-nowrap">{t(`type.${row.original.type}`)}</span>,
      },
      {
        id: "value",
        header: t("columns.value"),
        cell: ({ row }) => {
          const promo = row.original;
          const text =
            promo.type === "PERCENT"
              ? format.number(promo.value / 100, { style: "percent", maximumFractionDigits: 2 })
              : promo.type === "FIXED"
                ? money(promo.value)
                : t("freeDelivery");
          return <span className="font-medium whitespace-nowrap tabular-nums">{text}</span>;
        },
        meta: { align: "end" },
      },
      {
        id: "minTotal",
        header: t("columns.minTotal"),
        cell: ({ row }) =>
          row.original.minTotal === null || row.original.minTotal === 0 ? (
            <span className="text-xs text-muted-foreground">{t("noMinimum")}</span>
          ) : (
            <span className="whitespace-nowrap tabular-nums">{money(row.original.minTotal)}</span>
          ),
        meta: { align: "end" },
      },
      {
        id: "endsAt",
        header: t("columns.window"),
        cell: ({ row }) => {
          const { startsAt, endsAt } = row.original;
          const text =
            startsAt && endsAt
              ? t("windowRange", { start: date(startsAt), end: date(endsAt) })
              : startsAt
                ? t("windowFrom", { date: date(startsAt) })
                : endsAt
                  ? t("windowUntil", { date: date(endsAt) })
                  : t("windowAlways");
          return <span className={`text-xs whitespace-nowrap ${startsAt || endsAt ? "" : "text-muted-foreground"}`}>{text}</span>;
        },
        meta: { sortable: true },
      },
      {
        id: "usedCount",
        header: t("columns.usage"),
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">
            {row.original.usageLimit === null ? t("usageUnlimited", { used: row.original.usedCount }) : t("usage", { used: row.original.usedCount, limit: row.original.usageLimit })}
          </span>
        ),
        meta: { sortable: true, sortDescFirst: true, align: "end" },
      },
      {
        id: "scope",
        header: t("columns.scope"),
        cell: ({ row }) =>
          row.original.categoryPath ? (
            <span className="block max-w-56 truncate text-xs" title={row.original.categoryPath.join(" › ")}>
              {row.original.categoryPath.join(" › ")}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">{t("scopeAll")}</span>
          ),
      },
      {
        id: "status",
        header: t("columns.status"),
        cell: ({ row }) => <StatusBadge tone={PROMO_STATUS_TONE[row.original.status]}>{t(`status.${row.original.status}`)}</StatusBadge>,
      },
      actionsColumn<AdminPromoRow>(actionsFor, { getRowLabel: (row) => row.code }),
    ];
  }, [t, format, currency, openEdit, setActive, deleteOne]);

  const bulkActions = useMemo<BulkAction[]>(() => {
    const ids = (list: string[]) => list.map(Number);
    const activeResult = async (list: string[], active: boolean): Promise<BulkActionResult> => {
      const result = await setPromosActive({ ids: ids(list), active });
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
          const result = await deletePromosAction({ ids: ids(list) });
          if (result.ok) return { ok: true, message: t("bulk.deleted", { count: result.deleted }) };
          if (result.error === "in_use" && "inUse" in result) return { ok: false, error: "in_use", message: t("inUse", { count: result.inUse }) };
          return { ok: false, error: result.error };
        },
      },
    ];
  }, [t]);

  return (
    <>
      <DataTable
        config={PROMOS_TABLE}
        columns={columns}
        rows={rows}
        total={total}
        page={page}
        pageSize={pageSize}
        pageCount={pageCount}
        getRowId={(row) => String(row.id)}
        getRowLabel={(row) => row.code}
        filters={filters}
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
      {editor?.mode === "edit" && editor.promo === null && (
        <div role="status" className="fixed inset-x-0 bottom-4 z-[60] mx-auto flex w-fit items-center gap-2 rounded-md border border-border bg-surface px-4 py-2 text-sm shadow-lg">
          <Spinner className="size-4" />
          {t("editor.loading")}
        </div>
      )}
      {editor && (editor.mode === "new" || editor.promo !== null) && (
        <PromoDrawer
          key={editor.mode === "new" ? "new" : `edit-${editor.id}`}
          promo={editor.mode === "edit" ? editor.promo : null}
          categoryTree={categoryTree}
          onClose={closeEditor}
          onCreated={(promo) => {
            void setEditorParams({ edit: promo.id, new: null });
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
