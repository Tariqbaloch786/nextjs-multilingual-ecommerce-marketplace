"use client";

import type { ColumnDef, Row, RowData, Table } from "@tanstack/react-table";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useConfirm, type ConfirmOptions } from "@/components/admin/ui/ConfirmDialog";
import { Link } from "@/i18n/navigation";

/**
 * Column metadata understood by DataTable (module augmentation of TanStack's
 * ColumnMeta, so `meta: { … }` is typed in every column definition).
 */
declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the type parameters must match TanStack's declaration
  interface ColumnMeta<TData extends RowData, TValue> {
    /** Header becomes a sort button for the column id (server sorts by `?sort=<id>.asc|desc`). */
    sortable?: boolean;
    /** Sort id when it differs from the column id (implies sortable). */
    sortId?: string;
    /** First click sorts descending (dates, amounts). */
    sortDescFirst?: boolean;
    /** Cell/header alignment (logical). Default "start"; use "end" for numbers. */
    align?: "start" | "center" | "end";
    headerClassName?: string;
    cellClassName?: string;
    /** Render the cells as <th scope="row"> (the column that names the row). */
    rowHeader?: boolean;
    /** Screen-reader header text when the visible header is empty or an icon. */
    srHeader?: string;
  }
}

export const SELECT_COLUMN_ID = "__select";
export const ACTIONS_COLUMN_ID = "__actions";

function SelectAllCheckbox<TRow>({ table }: { table: Table<TRow> }) {
  const t = useTranslations("admin.table");
  const ref = useRef<HTMLInputElement>(null);
  const all = table.getIsAllPageRowsSelected();
  const some = table.getIsSomePageRowsSelected();
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some && !all;
  }, [some, all]);
  const rows = table.getRowModel().rows.length;
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={all && rows > 0}
      disabled={rows === 0}
      onChange={table.getToggleAllPageRowsSelectedHandler()}
      aria-label={t("selectAll")}
      className="size-4 cursor-pointer accent-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
    />
  );
}

function RowCheckbox<TRow>({ row, label }: { row: Row<TRow>; label: string | undefined }) {
  const t = useTranslations("admin.table");
  return (
    <input
      type="checkbox"
      checked={row.getIsSelected()}
      disabled={!row.getCanSelect()}
      onChange={row.getToggleSelectedHandler()}
      aria-label={label ? t("selectRow", { label }) : t("selectRowNumber", { number: row.index + 1 })}
      className="size-4 cursor-pointer accent-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
    />
  );
}

/**
 * Checkbox column for bulk actions. DataTable adds it automatically when
 * `bulkActions` is non-empty and no column has this id; add it yourself to
 * place it elsewhere. `getRowLabel` names the row in the checkbox label.
 */
export function selectColumn<TRow>(options: { getRowLabel?: (row: TRow) => string } = {}): ColumnDef<TRow, unknown> {
  return {
    id: SELECT_COLUMN_ID,
    enableSorting: false,
    meta: { headerClassName: "w-10", cellClassName: "w-10" },
    header: ({ table }) => <SelectAllCheckbox table={table} />,
    cell: ({ row }) => <RowCheckbox row={row} label={options.getRowLabel?.(row.original)} />,
  };
}

/** One entry of a row's action menu. */
export interface RowAction {
  label: string;
  icon?: LucideIcon;
  /** Locale-aware link (e.g. "/admin/products/12"). */
  href?: string;
  onSelect?: () => void | Promise<void>;
  destructive?: boolean;
  disabled?: boolean;
  /** Ask first (destructive actions should always pass one). */
  confirm?: ConfirmOptions;
}

/**
 * Trailing column with a "⋯" menu per row (role="menu"; arrow keys, Home/End,
 * Escape; rendered in a portal so the table's scroll container never clips it).
 *
 * ```ts
 * actionsColumn<ProductRow>((row) => [
 *   { label: t("edit"), icon: Pencil, href: `/admin/products/${row.id}` },
 *   { label: t("delete"), icon: Trash2, destructive: true, confirm: { title: t("deleteTitle"), destructive: true },
 *     onSelect: async () => { … } },
 * ], { getRowLabel: (row) => row.name })
 * ```
 */
export function actionsColumn<TRow>(getActions: (row: TRow) => RowAction[], options: { getRowLabel?: (row: TRow) => string } = {}): ColumnDef<TRow, unknown> {
  return {
    id: ACTIONS_COLUMN_ID,
    enableSorting: false,
    header: () => <ActionsHeader />,
    meta: { align: "end", headerClassName: "w-12", cellClassName: "w-12" },
    cell: ({ row }) => <RowActionsMenu actions={getActions(row.original)} rowLabel={options.getRowLabel?.(row.original)} />,
  };
}

const MENU_WIDTH = 224;
/** Before measuring: fixed and invisible so the first layout pass does not shift the page. */
const UNPOSITIONED: CSSProperties = { position: "fixed", top: 0, insetInlineEnd: 0, width: MENU_WIDTH, visibility: "hidden" };

function ActionsHeader() {
  const t = useTranslations("admin.table");
  return <span className="sr-only">{t("actions")}</span>;
}

/** The "⋯" button + menu used by `actionsColumn` (also usable on its own, e.g. in cards). */
export function RowActionsMenu({ actions, rowLabel }: { actions: RowAction[]; rowLabel?: string }) {
  const t = useTranslations("admin.table");
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties | null>(null);
  const positioned = style !== null;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { confirm, dialog } = useConfirm();
  const visible = actions.filter((action) => action.label);

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) requestAnimationFrame(() => triggerRef.current?.focus());
  };

  // Position next to the trigger (fixed, logical inline-end alignment); flip above when there is no room.
  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      setStyle(null);
      return;
    }
    const rect = triggerRef.current.getBoundingClientRect();
    const rtl = getComputedStyle(triggerRef.current).direction === "rtl";
    const menuHeight = menuRef.current?.offsetHeight ?? 0;
    const below = rect.bottom + 4 + menuHeight <= window.innerHeight || rect.top < menuHeight + 4;
    setStyle({
      position: "fixed",
      // logical-ok: viewport coordinates of the trigger; the edge is chosen from the text direction.
      insetInlineEnd: Math.max(8, rtl ? rect.left : window.innerWidth - rect.right), // logical-ok
      ...(below ? { top: rect.bottom + 4 } : { bottom: window.innerHeight - rect.top + 4 }),
      width: MENU_WIDTH,
      maxWidth: "calc(100vw - 16px)",
    });
  }, [open]);

  // Focus the first enabled item once the menu is positioned (visible).
  useEffect(() => {
    if (open && positioned) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [open, positioned]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onViewportChange = () => setOpen(false);
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open]);

  function onMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    const move = (next: number) => {
      event.preventDefault();
      items[(next + items.length) % items.length]?.focus();
    };
    if (event.key === "ArrowDown") move(index + 1);
    else if (event.key === "ArrowUp") move(index - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(items.length - 1);
    else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") close(false);
  }

  async function run(action: RowAction) {
    close(true);
    if (action.confirm && !(await confirm(action.confirm))) return;
    await action.onSelect?.();
  }

  if (visible.length === 0) return null;
  const itemClass = (action: RowAction) =>
    `flex w-full items-center gap-2 rounded-sm px-3 py-2 text-start text-sm focus:outline-none focus-visible:bg-surface-muted hover:bg-surface-muted aria-disabled:pointer-events-none aria-disabled:opacity-50 ${
      action.destructive ? "text-danger" : "text-foreground"
    }`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={rowLabel ? t("actionsFor", { label: rowLabel }) : t("actions")}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className="inline-flex size-8 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700"
      >
        <MoreHorizontal aria-hidden="true" className="size-4" />
      </button>
      {open &&
        createPortal(
          <div ref={menuRef} role="menu" aria-label={rowLabel ?? t("actions")} style={style ?? UNPOSITIONED} onKeyDown={onMenuKeyDown} className="z-[65] rounded-md border border-border bg-surface p-1 shadow-lg">
            {visible.map((action, index) => {
              const Icon = action.icon;
              const content = (
                <>
                  {Icon && <Icon aria-hidden="true" className="size-4 shrink-0" />}
                  <span className="min-w-0 truncate">{action.label}</span>
                </>
              );
              return action.href && !action.disabled ? (
                <Link key={index} role="menuitem" tabIndex={-1} href={action.href} onClick={() => setOpen(false)} className={itemClass(action)}>
                  {content}
                </Link>
              ) : (
                <button
                  key={index}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  aria-disabled={action.disabled || undefined}
                  onClick={() => {
                    if (!action.disabled) void run(action);
                  }}
                  className={itemClass(action)}
                >
                  {content}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
      {dialog}
    </>
  );
}
