"use client";

import { flexRender, getCoreRowModel, useReactTable, type RowSelectionState, type TableOptions, type Updater } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronsUpDown, Inbox, RotateCcw, Search, SearchX, type LucideIcon } from "lucide-react";
import { useQueryStates } from "nuqs";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { isAdminActionErrorCode } from "@/components/admin/ui/action-errors";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm, type ConfirmOptions } from "@/components/admin/ui/ConfirmDialog";
import { SELECT_COLUMN_ID, selectColumn } from "@/components/admin/ui/data-table-columns";
import { BooleanFilter, DateRangeFilter, MultiSelectFilter, SelectFilter } from "@/components/admin/ui/data-table-filters";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { Pagination } from "@/components/admin/ui/Pagination";
import { useRouter } from "@/i18n/navigation";
import {
  clampPage,
  clampPageSize,
  DEFAULT_PAGE_SIZE,
  formatSort,
  isMultiFilter,
  normalizeQuery,
  parseSort,
  tableParsers,
  type FilterDef,
  type FilterKey,
  type TableConfig,
} from "@/lib/admin/table-params";

/**
 * Server-driven data table (TanStack Table v8 in manual mode). The URL is the
 * state: search, filters, sorting and paging are written to the query string
 * with nuqs (shallow: false + a transition), so the SERVER page re-queries and
 * passes new `rows`/`total`; a progress bar shows while it loads.
 *
 * Columns are TanStack ColumnDefs (create them in the client component that
 * renders the table). `meta` options (typed): `sortable` / `sortId` /
 * `sortDescFirst`, `align`, `headerClassName`, `cellClassName`, `rowHeader`,
 * `srHeader` — see data-table-columns.tsx. Helpers: `selectColumn()`
 * (added automatically with `bulkActions`), `actionsColumn(getActions)`.
 *
 * Bulk actions appear in a sticky bar when rows are selected; destructive
 * ones (or ones with `confirm`) ask first. `onRun(ids)` returns
 * `{ ok: true, message? }` → success toast, selection cleared, router.refresh()
 * — or `{ ok: false, error?, message? }` → error toast (error = AdminActionError
 * code → admin.common.errors.<code>). Selection is per page and resets when
 * the rows change.
 */
export interface BulkActionResult {
  ok: boolean;
  /** Translated message for the toast (defaults: admin.table.bulk.done / the error code's message). */
  message?: string;
  /** AdminActionError code when ok is false. */
  error?: string;
}

export interface BulkAction {
  id: string;
  label: string;
  icon?: LucideIcon;
  destructive?: boolean;
  /** Confirmation texts; destructive actions always confirm (with default texts when omitted). */
  confirm?: Partial<ConfirmOptions>;
  onRun: (ids: string[]) => Promise<BulkActionResult>;
}

export interface DataTableProps<TRow, C extends TableConfig> {
  /** The same config object the server page passed to parseTableParams. */
  config: C;
  columns: TableOptions<TRow>["columns"];
  rows: TRow[];
  /** Total matching rows (all pages). */
  total: number;
  /** Page count from the server (default: derived from total and page size). */
  pageCount?: number;
  /** Server-resolved page / page size (from resolvePage); default: read from the URL. */
  page?: number;
  pageSize?: number;
  /** Stable row id (string), used for selection and bulk actions. */
  getRowId: (row: TRow) => string;
  /** Names a row in checkbox labels ("Select Summer dress"). */
  getRowLabel?: (row: TRow) => string;
  filters?: FilterDef<FilterKey<C>>[];
  /** Search box (default true) and its placeholder (default admin.table.searchPlaceholder). */
  searchable?: boolean;
  searchPlaceholder?: string;
  bulkActions?: BulkAction[];
  /** Replaces the default empty state. */
  emptyState?: ReactNode;
  /** Extra toolbar content at the inline end (e.g. "Add product", "Export CSV"). */
  toolbar?: ReactNode;
  /** Accessible name of the table (visually hidden caption); default admin.table.label. */
  caption?: string;
  rowClassName?: (row: TRow) => string | undefined;
}

type RawValue = string | string[] | null;

const ALIGN: Record<"start" | "center" | "end", string> = { start: "text-start", center: "text-center", end: "text-end" };

export function DataTable<TRow, C extends TableConfig>({
  config,
  columns,
  rows,
  total,
  pageCount,
  page: serverPage,
  pageSize: serverPageSize,
  getRowId,
  getRowLabel,
  filters = [],
  searchable = true,
  searchPlaceholder,
  bulkActions = [],
  emptyState,
  toolbar,
  caption,
  rowClassName,
}: DataTableProps<TRow, C>) {
  const t = useTranslations("admin.table");
  const tCommon = useTranslations("admin.common");
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const parsers = useMemo(() => tableParsers(config), [config]);
  const [params, setParams] = useQueryStates(parsers, {
    shallow: false,
    history: "push",
    clearOnDefault: true,
    scroll: false,
    startTransition,
  });
  const { confirm, dialog } = useConfirm();

  const raw = (key: string): RawValue => (params[key] ?? null) as RawValue;
  const sort = parseSort(raw("sort") as string | null, config);
  const defaultPageSize = config.defaultPageSize ?? DEFAULT_PAGE_SIZE;
  const page = serverPage ?? clampPage(raw("page") as string | null);
  const pageSize = serverPageSize ?? clampPageSize(raw("size") as string | null, defaultPageSize);

  /* ---------------- search (debounced 300 ms) ---------------- */
  const urlQuery = (raw("q") as string | null) ?? "";
  const [query, setQuery] = useState(urlQuery);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    // URL changed from elsewhere (back button, reset): adopt it unless the person is typing.
    if (timerRef.current !== null) return;
    setQuery((current) => (normalizeQuery(current) === urlQuery ? current : urlQuery));
  }, [urlQuery]);
  useEffect(() => () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
  }, []);
  const commitQuery = useCallback(
    (value: string) => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = null;
      const normalized = normalizeQuery(value);
      if (normalized !== urlQuery) void setParams({ q: normalized === "" ? null : normalized, page: null }, { history: "replace" });
    },
    [setParams, urlQuery],
  );
  const onQueryChange = (value: string) => {
    setQuery(value);
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => commitQuery(value), 300);
  };

  /* ---------------- filters / sort / paging ---------------- */
  const setFilter = (key: string, value: RawValue) => {
    const empty = value === null || (Array.isArray(value) && value.length === 0);
    void setParams({ [key]: empty ? null : value, page: null });
  };
  const filterKeys = Object.keys(config.filters ?? {});
  const activeFilterCount = filterKeys.reduce((count, key) => {
    const value = raw(key);
    return count + (Array.isArray(value) ? (value.length > 0 ? 1 : 0) : value ? 1 : 0);
  }, 0);
  const hasActive = activeFilterCount > 0 || urlQuery !== "";
  const resetAll = () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
    setQuery("");
    const cleared: Record<string, null> = { q: null, page: null };
    for (const key of filterKeys) cleared[key] = null;
    void setParams(cleared);
  };
  const toggleSort = (id: string, descFirst: boolean) => {
    const next = sort.id === id ? { id, desc: !sort.desc } : { id, desc: descFirst };
    void setParams({ sort: formatSort(next), page: null });
  };

  /* ---------------- selection ---------------- */
  const rowKey = useMemo(() => rows.map(getRowId).join("\u0000"), [rows, getRowId]);
  const [selectionState, setSelectionState] = useState<{ key: string; selection: RowSelectionState }>({ key: rowKey, selection: {} });
  const rowSelection = selectionState.key === rowKey ? selectionState.selection : {};
  const onRowSelectionChange = (updater: Updater<RowSelectionState>) => {
    const next = typeof updater === "function" ? updater(rowSelection) : updater;
    setSelectionState({ key: rowKey, selection: next });
  };
  const clearSelection = () => setSelectionState({ key: rowKey, selection: {} });

  const allColumns = useMemo(() => {
    if (bulkActions.length === 0 || columns.some((column) => column.id === SELECT_COLUMN_ID)) return columns;
    return [selectColumn<TRow>({ getRowLabel }), ...columns];
  }, [bulkActions.length, columns, getRowLabel]);

  const table = useReactTable({
    data: rows,
    columns: allColumns,
    getRowId: (row) => getRowId(row),
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualSorting: true,
    manualFiltering: true,
    pageCount: pageCount ?? Math.max(1, Math.ceil(total / pageSize)),
    enableRowSelection: bulkActions.length > 0,
    state: { rowSelection },
    onRowSelectionChange,
  });

  const selectedIds = Object.keys(rowSelection).filter((id) => rowSelection[id]);
  const [runningAction, setRunningAction] = useState<string | null>(null);

  async function runBulk(action: BulkAction) {
    const ids = [...selectedIds];
    if (ids.length === 0 || runningAction) return;
    if (action.destructive || action.confirm) {
      const ok = await confirm({
        title: action.confirm?.title ?? t("bulk.confirmTitle", { action: action.label, count: ids.length }),
        description: action.confirm?.description ?? (action.destructive ? t("bulk.confirmDestructive", { count: ids.length }) : undefined),
        confirmLabel: action.confirm?.confirmLabel ?? action.label,
        cancelLabel: action.confirm?.cancelLabel,
        destructive: action.confirm?.destructive ?? action.destructive,
      });
      if (!ok) return;
    }
    setRunningAction(action.id);
    try {
      const result = await action.onRun(ids);
      if (result.ok) {
        toast.success(result.message ?? t("bulk.done", { count: ids.length }));
        clearSelection();
        startTransition(() => router.refresh());
      } else {
        const code = isAdminActionErrorCode(result.error) ? result.error : "unknown";
        toast.error(result.message ?? tCommon(`errors.${code}`));
      }
    } catch {
      toast.error(tCommon("errors.unknown"));
    } finally {
      setRunningAction(null);
    }
  }

  const label = caption ?? t("label");

  return (
    <div className="min-w-0 space-y-3">
      {/* Toolbar */}
      {(searchable || filters.length > 0 || toolbar) && (
        <div className="flex flex-wrap items-center gap-2">
          {searchable && (
            <div role="search" className="w-full sm:w-auto sm:min-w-64 sm:flex-1 lg:max-w-sm">
              <label className="flex h-10 items-center gap-2 rounded-sm border border-border bg-surface px-3 focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-brand-700">
                <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <span className="sr-only">{searchPlaceholder ?? t("searchPlaceholder")}</span>
                <input
                  type="search"
                  value={query}
                  onChange={(event) => onQueryChange(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitQuery(query);
                    }
                  }}
                  maxLength={200}
                  placeholder={searchPlaceholder ?? t("searchPlaceholder")}
                  className="h-full min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
                />
              </label>
            </div>
          )}
          {filters.map((def) => {
            const spec = config.filters?.[def.id];
            const value = raw(def.id);
            const asString = Array.isArray(value) ? (value[0] ?? null) : value;
            const asList = Array.isArray(value) ? value : value ? [value] : [];
            switch (def.type) {
              case "select":
                return <SelectFilter key={def.id} def={def} value={asString} onChange={(next) => setFilter(def.id, spec && isMultiFilter(spec) ? (next ? [next] : []) : next)} />;
              case "boolean":
                return <BooleanFilter key={def.id} def={def} value={asString} onChange={(next) => setFilter(def.id, next)} />;
              case "dateRange":
                return <DateRangeFilter key={def.id} def={def} value={asString} onChange={(next) => setFilter(def.id, next)} />;
              case "multiSelect":
                return <MultiSelectFilter key={def.id} def={def} value={asList} onChange={(next) => setFilter(def.id, spec && isMultiFilter(spec) ? next : (next[next.length - 1] ?? null))} />;
            }
          })}
          {hasActive && (
            <Button variant="ghost" size="md" icon={RotateCcw} onClick={resetAll}>
              {t("reset")}
            </Button>
          )}
          {toolbar && <div className="flex flex-wrap items-center gap-2 sm:ms-auto">{toolbar}</div>}
        </div>
      )}

      {/* Table card */}
      <div className="relative min-w-0 rounded-md border border-border bg-surface">
        {isPending && (
          <div role="progressbar" aria-label={tCommon("loading")} className="absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden rounded-t-md bg-brand-100">
            <div className="h-full w-1/3 animate-pulse bg-brand-600 motion-reduce:animate-none" />
          </div>
        )}
        {/* relative: the sr-only labels inside are position:absolute and would otherwise escape the scroll box and widen the page */}
        <div role="region" aria-label={label} tabIndex={0} className="relative overflow-x-auto rounded-t-md focus-visible:outline-2 focus-visible:outline-brand-700">
          <table aria-busy={isPending || undefined} className={`w-full border-collapse text-sm transition-opacity ${isPending ? "opacity-60" : ""}`}>
            <caption className="sr-only">{label}</caption>
            <thead className="bg-surface-muted text-xs text-muted-foreground">
              {table.getHeaderGroups().map((group) => (
                <tr key={group.id}>
                  {group.headers.map((header) => {
                    const meta = header.column.columnDef.meta;
                    const sortId = meta?.sortId ?? (meta?.sortable ? header.column.id : undefined);
                    const sorted = sortId !== undefined && sort.id === sortId;
                    const align = meta?.align ?? "start";
                    const content = header.isPlaceholder ? null : flexRender(header.column.columnDef.header, header.getContext());
                    const SortIcon = sorted ? (sort.desc ? ArrowDown : ArrowUp) : ChevronsUpDown;
                    return (
                      <th
                        key={header.id}
                        scope="col"
                        colSpan={header.colSpan}
                        aria-sort={sortId === undefined ? undefined : sorted ? (sort.desc ? "descending" : "ascending") : "none"}
                        className={`h-10 border-b border-border px-3 font-medium whitespace-nowrap ${ALIGN[align]} ${meta?.headerClassName ?? ""}`}
                      >
                        {sortId !== undefined ? (
                          <button
                            type="button"
                            onClick={() => toggleSort(sortId, meta?.sortDescFirst ?? false)}
                            className={`-mx-1 inline-flex items-center gap-1 rounded-xs px-1 py-0.5 hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700 ${sorted ? "text-foreground" : ""} ${align === "end" ? "flex-row-reverse" : ""}`}
                          >
                            <span>{content}</span>
                            <SortIcon aria-hidden="true" className={`size-3.5 shrink-0 ${sorted ? "" : "opacity-50"}`} />
                          </button>
                        ) : (
                          content
                        )}
                        {meta?.srHeader && <span className="sr-only">{meta.srHeader}</span>}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {table.getRowModel().rows.map((row) => (
                <tr
                  key={row.id}
                  data-selected={row.getIsSelected() || undefined}
                  className={`border-b border-border last:border-b-0 hover:bg-surface-muted/60 data-selected:bg-brand-50 ${rowClassName?.(row.original) ?? ""}`}
                >
                  {row.getVisibleCells().map((cell) => {
                    const meta = cell.column.columnDef.meta;
                    const className = `px-3 py-2.5 align-middle ${ALIGN[meta?.align ?? "start"]} ${meta?.cellClassName ?? ""}`;
                    const content = flexRender(cell.column.columnDef.cell, cell.getContext());
                    return meta?.rowHeader ? (
                      <th key={cell.id} scope="row" className={`${className} font-medium`}>
                        {content}
                      </th>
                    ) : (
                      <td key={cell.id} className={className}>
                        {content}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && (
          <div className="border-t border-border">
              {emptyState ??
                (hasActive ? (
                  <EmptyState
                    icon={SearchX}
                    title={t("noResults")}
                    description={t("noResultsHint")}
                    action={
                      <Button icon={RotateCcw} onClick={resetAll}>
                        {t("reset")}
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState icon={Inbox} title={t("empty")} />
                ))}
          </div>
        )}
        <div className="border-t border-border px-3 py-2">
          <Pagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(next) => void setParams({ page: String(clampPage(next)) })}
            onPageSizeChange={(size) => void setParams({ size: String(clampPageSize(size, defaultPageSize)), page: null })}
          />
        </div>
      </div>

      {/* Bulk bar */}
      <p className="sr-only" aria-live="polite">
        {selectedIds.length > 0 ? t("bulk.selected", { count: selectedIds.length }) : ""}
      </p>
      {bulkActions.length > 0 && selectedIds.length > 0 && (
        <div
          role="region"
          aria-label={t("bulk.label")}
          className="sticky bottom-3 z-20 flex flex-wrap items-center gap-2 rounded-md border border-brand-200 bg-surface px-3 py-2 shadow-lg"
        >
          <p className="me-auto text-sm font-medium tabular-nums">{t("bulk.selected", { count: selectedIds.length })}</p>
          {bulkActions.map((action) => (
            <Button
              key={action.id}
              size="sm"
              variant={action.destructive ? "danger" : "secondary"}
              icon={action.icon}
              loading={runningAction === action.id}
              disabled={runningAction !== null && runningAction !== action.id}
              onClick={() => void runBulk(action)}
            >
              {action.label}
            </Button>
          ))}
          <Button size="sm" variant="ghost" onClick={clearSelection} disabled={runningAction !== null}>
            {t("bulk.clear")}
          </Button>
        </div>
      )}
      {dialog}
    </div>
  );
}
