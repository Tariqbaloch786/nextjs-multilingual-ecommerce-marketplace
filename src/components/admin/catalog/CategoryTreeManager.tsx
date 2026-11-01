"use client";

import {
  ArrowDown,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ExternalLink,
  Eye,
  EyeOff,
  Folder,
  FolderPlus,
  FolderTree,
  GripVertical,
  MoveRight,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import Image from "next/image";
import { useLocale, useTranslations } from "next-intl";
import { parseAsInteger, useQueryStates } from "nuqs";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { deleteCategoryAction, moveCategoryAction, setCategoryActiveAction, type CatalogActionFailure } from "@/actions/admin/catalog";
import { categoryIcon } from "@/components/admin/catalog/category-icons";
import {
  ancestorsOf,
  applyMove,
  checkPlacement,
  childIds,
  depthOf,
  indexCategories,
  MAX_CATEGORY_DEPTH,
  positionOf,
  totalProductCounts,
  type CategoryIndex,
  type MoveProblem,
} from "@/components/admin/catalog/category-rules";
import { CategoryEditorDrawer, categoryFailureMessage, type CategoryEditorTarget } from "@/components/admin/catalog/CategoryEditorDrawer";
import { DeleteBlockedDialog, MoveCategoryDialog, type DeleteBlock } from "@/components/admin/catalog/CategoryDialogs";
import { TranslationDots } from "@/components/admin/catalog/TranslationDots";
import { inputClassName } from "@/components/admin/form/fields";
import { useAdminToast } from "@/components/admin/shell/admin-toast";
import { Button } from "@/components/admin/ui/Button";
import { useConfirm } from "@/components/admin/ui/ConfirmDialog";
import { RowActionsMenu, type RowAction } from "@/components/admin/ui/data-table-columns";
import { EmptyState } from "@/components/admin/ui/EmptyState";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import { normalizeForSearch, type CategoryTreeNode } from "@/components/admin/ui/tree-utils";
import { useRouter } from "@/i18n/navigation";
import type { AdminCategoryRow } from "@/lib/admin/catalog";

type Zone = "before" | "after" | "inside";

interface DropTarget {
  overId: number;
  /** Indicator: a line before / after the row, or the row highlighted. */
  indicator: Zone;
  /** Tree level the line is drawn at (1 = roots). */
  level: number;
  parentId: number | null;
  position: number;
  problem: MoveProblem | null;
  noop: boolean;
}

interface DragState {
  id: number;
  pointerId: number;
  startY: number;
  started: boolean;
  target: DropTarget | null;
}

const EXPANDED_KEY = "admin:categories-expanded";
/** Indentation per level (rem). */
const INDENT = 1.25;
const DRAG_THRESHOLD_PX = 4;
const EDGE_SCROLL_PX = 72;

const indentStyle = (level: number) => ({ paddingInlineStart: `${0.25 + (level - 1) * INDENT}rem` });

function siblingsWithout(index: CategoryIndex, parentId: number | null, id: number): number[] {
  return childIds(index, parentId).filter((sibling) => sibling !== id);
}

/** Where a drop on `overId` in `zone` would put `movingId` (null = nowhere: the row itself). */
function dropTargetFor(index: CategoryIndex, movingId: number, overId: number, zone: Zone, overExpanded: boolean): DropTarget | null {
  if (overId === movingId) return null;
  const over = index.byId.get(overId);
  if (!over) return null;
  const overLevel = depthOf(index, overId);
  let parentId: number | null;
  let position: number;
  let indicator: Zone = zone;
  let level = overLevel;
  if (zone === "inside" || (zone === "after" && overExpanded && childIds(index, overId).length > 0)) {
    parentId = overId;
    position = zone === "inside" ? siblingsWithout(index, overId, movingId).length : 0;
    if (zone === "after") level = overLevel + 1;
    else indicator = "inside";
  } else {
    parentId = over.parentId !== null && index.byId.has(over.parentId) ? over.parentId : null;
    const siblings = siblingsWithout(index, parentId, movingId);
    const at = siblings.indexOf(overId);
    position = zone === "before" ? at : at + 1;
  }
  const current = positionOf(index, movingId);
  const noop = current.parentId === parentId && current.position === position;
  return { overId, indicator, level, parentId, position, problem: noop ? null : checkPlacement(index, movingId, parentId), noop };
}

function pickerTreeOf(index: CategoryIndex<AdminCategoryRow>): CategoryTreeNode[] {
  const build = (parentId: number | null, depth: number): CategoryTreeNode[] =>
    depth > MAX_CATEGORY_DEPTH + 1
      ? []
      : childIds(index, parentId).map((id) => {
          const row = index.byId.get(id) as AdminCategoryRow;
          const kids = build(id, depth + 1);
          return { id, name: row.name, ...(kids.length > 0 ? { children: kids } : {}), ...(row.isActive ? {} : { inactive: true }) };
        });
  return build(null, 1);
}

/**
 * /admin/categories: the whole category tree (not a table) with product counts,
 * visibility and translation status per category.
 *   - Pointer drag-and-drop (mouse, touch, pen) on the handle: drop before / after a row
 *     or into it; invalid targets (cycle, more than 3 levels, a category with products)
 *     are shown in red with the reason and refused.
 *   - Keyboard: on a focused handle ↑ / ↓ reorder, → nests under the previous sibling,
 *     ← moves one level up (mirrored in RTL); the row menu has the same moves plus
 *     "Move to…" (tree picker dialog).
 *   - Moves are optimistic, sent one after another and the tree is refreshed when the
 *     queue drains (a refused move restores the server state).
 *   - Editor drawer: ?edit={id}, ?new=1&parent={id} (shallow URL state).
 */
export function CategoryTreeManager({ rows }: { rows: AdminCategoryRow[] }) {
  const t = useTranslations("admin.categories");
  const locale = useLocale();
  const router = useRouter();
  const notify = useAdminToast();
  const { confirm, dialog } = useConfirm();

  // Local copy for optimistic moves; replaced whenever the server sends new rows.
  const [items, setItems] = useState(rows);
  const [rowsSeen, setRowsSeen] = useState(rows);
  if (rows !== rowsSeen) {
    setRowsSeen(rows);
    setItems(rows);
  }
  const serverRows = useRef(rows);
  useEffect(() => {
    serverRows.current = rows;
  }, [rows]);

  const index = useMemo(() => indexCategories(items), [items]);
  const totals = useMemo(() => totalProductCounts(index), [index]);
  const pickerTree = useMemo(() => pickerTreeOf(index), [index]);

  const [query, setQuery] = useQueryStates({ edit: parseAsInteger, new: parseAsInteger, parent: parseAsInteger }, { history: "replace", shallow: true, scroll: false });
  const target: CategoryEditorTarget | null = query.edit !== null ? { kind: "edit", id: query.edit } : query.new === 1 ? { kind: "new", parentId: query.parent } : null;
  const openEditor = useCallback((id: number) => void setQuery({ edit: id, new: null, parent: null }), [setQuery]);
  const openNew = useCallback((parentId: number | null) => void setQuery({ edit: null, new: 1, parent: parentId }), [setQuery]);
  const closeEditor = useCallback(() => void setQuery({ edit: null, new: null, parent: null }), [setQuery]);

  // Expanded rows (roots by default; remembered per browser).
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set(rows.filter((row) => row.parentId === null).map((row) => row.id)));
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(EXPANDED_KEY);
      if (stored) {
        const ids = JSON.parse(stored) as unknown;
        if (Array.isArray(ids)) setExpanded(new Set(ids.filter((id): id is number => typeof id === "number")));
      }
    } catch {
      // storage unavailable: keep the default
    }
  }, []);
  const saveExpanded = (next: Set<number>) => {
    setExpanded(next);
    try {
      window.localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next]));
    } catch {
      // ignore
    }
  };
  const toggle = (id: number) => {
    const next = new Set(expanded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    saveExpanded(next);
  };

  // Filter: matches plus their ancestors, everything along the way expanded.
  const [filter, setFilter] = useState("");
  const needle = normalizeForSearch(filter);
  const visibleIds = useMemo(() => {
    if (needle === "") return null;
    const visible = new Set<number>();
    for (const row of items) {
      if (!normalizeForSearch(row.name).includes(needle)) continue;
      visible.add(row.id);
      for (const ancestor of ancestorsOf(index, row.id)) visible.add(ancestor);
    }
    return visible;
  }, [needle, items, index]);

  const hiddenByParent = useMemo(() => {
    const out = new Set<number>();
    for (const row of items) if (row.isActive && ancestorsOf(index, row.id).some((id) => index.byId.get(id)?.isActive === false)) out.add(row.id);
    return out;
  }, [items, index]);

  // ---------------------------------------------------------------------------
  // Moves (optimistic, serialized)
  // ---------------------------------------------------------------------------
  const [announcement, setAnnouncement] = useState("");
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  const failed = useRef(false);
  const focusHandle = useRef<number | null>(null);
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
    if (focusHandle.current !== null) {
      const id = focusHandle.current;
      focusHandle.current = null;
      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-category-handle="${id}"]`)?.focus());
    }
  }, [items]);

  const nameOf = useCallback((id: number | null) => (id === null ? t("announce.topLevel") : (index.byId.get(id)?.name ?? `#${id}`)), [index, t]);
  const reasonOf = useCallback((problem: MoveProblem) => t(`errors.${problem}`), [t]);

  const moveFailureText = useCallback(
    (result: CatalogActionFailure): string => {
      const key = categoryFailureMessage(result);
      if (key === "admin.categories.errors.cycle") return t("errors.cycle");
      if (key === "admin.categories.errors.depth") return t("errors.depth");
      if (key === "admin.categories.errors.parentHasProducts") return t("errors.parentHasProducts");
      if (key === "admin.categories.errors.notFound") return t("errors.notFound");
      return "";
    },
    [t],
  );

  const commitMove = useCallback(
    (id: number, parentId: number | null, position: number, options: { keyboard?: boolean } = {}) => {
      const current = itemsRef.current;
      const currentIndex = indexCategories(current);
      const problem = checkPlacement(currentIndex, id, parentId);
      const name = currentIndex.byId.get(id)?.name ?? `#${id}`;
      if (problem) {
        const reason = problem === "notFound" ? t("errors.notFound") : reasonOf(problem);
        setAnnouncement(t("announce.notAllowed", { name, reason }));
        notify.error(reason);
        return;
      }
      const next = applyMove(current, id, parentId, position);
      if (next.every((row, at) => row === current[at])) return;
      setItems(next);
      itemsRef.current = next;
      if (parentId !== null) setExpanded((open) => (open.has(parentId) ? open : new Set([...open, parentId])));
      if (options.keyboard) focusHandle.current = id;
      const nextIndex = indexCategories(next);
      const where = positionOf(nextIndex, id);
      setAnnouncement(t("announce.position", { name, position: where.position + 1, count: where.count, parent: nameOf(parentId) }));

      pending.current += 1;
      queue.current = queue.current.then(async () => {
        let result: Awaited<ReturnType<typeof moveCategoryAction>>;
        try {
          result = await moveCategoryAction({ id, parentId, position });
        } catch {
          result = { ok: false, error: "unknown" };
        }
        pending.current -= 1;
        if (!result.ok) {
          failed.current = true;
          const text = moveFailureText(result);
          if (text) notify.error(text);
          else notify.actionError(result.error);
        }
        if (pending.current === 0) {
          if (failed.current) {
            failed.current = false;
            setItems(serverRows.current);
          } else {
            notify.success(t("moved", { name }));
          }
          router.refresh();
        }
      });
    },
    [moveFailureText, nameOf, notify, reasonOf, router, t],
  );

  /** Keyboard / menu moves relative to the current place. */
  const moveBy = useCallback(
    (id: number, kind: "up" | "down" | "indent" | "outdent", keyboard: boolean) => {
      const current = indexCategories(itemsRef.current);
      const where = positionOf(current, id);
      const siblings = childIds(current, where.parentId);
      if (kind === "up" && where.position > 0) commitMove(id, where.parentId, where.position - 1, { keyboard });
      else if (kind === "down" && where.position < where.count - 1) commitMove(id, where.parentId, where.position + 1, { keyboard });
      else if (kind === "indent" && where.position > 0) {
        const newParent = siblings[where.position - 1];
        commitMove(id, newParent, childIds(current, newParent).length, { keyboard });
      } else if (kind === "outdent" && where.parentId !== null) {
        const parent = current.byId.get(where.parentId);
        const grand = parent?.parentId ?? null;
        const parentPosition = positionOf(current, where.parentId).position;
        commitMove(id, grand, parentPosition + 1, { keyboard });
      }
    },
    [commitMove],
  );

  function onHandleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, id: number) {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const kind =
      event.key === "ArrowUp" ? "up" : event.key === "ArrowDown" ? "down" : event.key === (rtl ? "ArrowLeft" : "ArrowRight") ? "indent" : event.key === (rtl ? "ArrowRight" : "ArrowLeft") ? "outdent" : null;
    if (!kind) return;
    event.preventDefault();
    moveBy(id, kind, true);
  }

  // ---------------------------------------------------------------------------
  // Pointer drag-and-drop
  // ---------------------------------------------------------------------------
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const updateDrag = (next: DragState | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  useEffect(() => {
    if (!drag?.started) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") updateDrag(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drag?.started]);

  function onHandlePointerDown(event: ReactPointerEvent<HTMLButtonElement>, id: number) {
    if (event.button !== 0 || visibleIds !== null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    updateDrag({ id, pointerId: event.pointerId, startY: event.clientY, started: false, target: null });
  }

  function onHandlePointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    if (!state.started && Math.abs(event.clientY - state.startY) < DRAG_THRESHOLD_PX) return;
    if (event.clientY < EDGE_SCROLL_PX) window.scrollBy(0, -12);
    else if (event.clientY > window.innerHeight - EDGE_SCROLL_PX) window.scrollBy(0, 12);
    const element = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-category-row]");
    let target: DropTarget | null = null;
    if (element) {
      const overId = Number(element.dataset.categoryRow);
      const rect = element.getBoundingClientRect();
      const ratio = (event.clientY - rect.top) / Math.max(rect.height, 1);
      const zone: Zone = ratio < 0.3 ? "before" : ratio > 0.7 ? "after" : "inside";
      target = dropTargetFor(index, state.id, overId, zone, expanded.has(overId));
    }
    updateDrag({ ...state, started: true, target });
  }

  function onHandlePointerUp(event: ReactPointerEvent<HTMLButtonElement>) {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    updateDrag(null);
    const target = state.target;
    if (!state.started || !target || target.noop) return;
    commitMove(state.id, target.parentId, target.position);
  }

  const dragStatus = (() => {
    if (!drag?.started) return null;
    const target = drag.target;
    if (!target || target.noop) return null;
    const name = nameOf(target.overId);
    if (target.problem) return { ok: false, text: t("announce.notAllowed", { name: nameOf(drag.id), reason: target.problem === "notFound" ? t("errors.notFound") : reasonOf(target.problem) }) };
    const label = target.indicator === "inside" || target.level > depthOf(index, target.overId) ? t("announce.dropInside", { name }) : target.indicator === "before" ? t("announce.dropBefore", { name }) : t("announce.dropAfter", { name });
    return { ok: true, text: label };
  })();

  // ---------------------------------------------------------------------------
  // Show / hide, delete
  // ---------------------------------------------------------------------------
  const [moveRow, setMoveRow] = useState<number | null>(null);
  const [blocked, setBlocked] = useState<DeleteBlock | null>(null);

  const setActive = useCallback(
    async (id: number, isActive: boolean) => {
      const name = nameOf(id);
      const result = await setCategoryActiveAction({ id, isActive });
      if (!result.ok) {
        notify.actionError(result.error);
        return;
      }
      setItems((current) => current.map((row) => (row.id === id ? { ...row, isActive } : row)));
      notify.success(isActive ? t("shown", { name }) : t("hiddenDone", { name }));
      router.refresh();
    },
    [nameOf, notify, router, t],
  );

  const requestDelete = useCallback(
    async (id: number) => {
      const row = index.byId.get(id);
      if (!row) return;
      const block: DeleteBlock = {
        id,
        name: row.name,
        nameLocale: row.nameLocale,
        isActive: row.isActive,
        children: childIds(index, id).length,
        products: totals.get(id) ?? 0,
        promos: row.promoCodes,
        banners: row.bannerLinks,
      };
      if (block.children > 0 || block.products > 0 || block.promos.length > 0 || block.banners > 0) {
        setBlocked(block);
        return;
      }
      const ok = await confirm({ title: t("delete.title", { name: row.name }), description: t("delete.description"), destructive: true });
      if (!ok) return;
      const result = await deleteCategoryAction({ id });
      if (!result.ok) {
        if (result.error === "in_use" && result.usage) {
          setBlocked({ ...block, children: result.usage.children ?? 0, products: result.usage.products ?? 0, promos: result.usage.promos ?? [], banners: result.usage.banners ?? 0 });
        } else notify.actionError(result.error);
        return;
      }
      notify.success(t("delete.done", { name: row.name }));
      if (query.edit === id) closeEditor();
      setItems((current) => current.filter((entry) => entry.id !== id));
      router.refresh();
    },
    [closeEditor, confirm, index, notify, query.edit, router, t, totals],
  );

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------
  const rowActions = (row: AdminCategoryRow): RowAction[] => {
    const where = positionOf(index, row.id);
    const depth = depthOf(index, row.id);
    const visibleInStore = row.isActive && !hiddenByParent.has(row.id);
    return [
      { label: t("actions.edit"), icon: Pencil, onSelect: () => openEditor(row.id) },
      { label: t("actions.addChild"), icon: FolderPlus, onSelect: () => openNew(row.id), disabled: depth >= MAX_CATEGORY_DEPTH || row.directProducts > 0 },
      { label: t("actions.moveUp"), icon: ArrowUp, onSelect: () => moveBy(row.id, "up", false), disabled: where.position <= 0 },
      { label: t("actions.moveDown"), icon: ArrowDown, onSelect: () => moveBy(row.id, "down", false), disabled: where.position >= where.count - 1 },
      { label: t("actions.indent"), icon: ArrowRightToLine, onSelect: () => moveBy(row.id, "indent", false), disabled: where.position <= 0 },
      { label: t("actions.outdent"), icon: ArrowLeftToLine, onSelect: () => moveBy(row.id, "outdent", false), disabled: where.parentId === null },
      { label: t("actions.moveTo"), icon: MoveRight, onSelect: () => setMoveRow(row.id) },
      row.isActive
        ? { label: t("actions.hide"), icon: EyeOff, onSelect: () => setActive(row.id, false) }
        : { label: t("actions.show"), icon: Eye, onSelect: () => setActive(row.id, true) },
      {
        label: t("actions.view"),
        icon: ExternalLink,
        disabled: !visibleInStore,
        onSelect: () => {
          window.open(`/${locale}/c/${row.id}`, "_blank", "noopener,noreferrer");
        },
      },
      { label: t("actions.delete"), icon: Trash2, destructive: true, onSelect: () => requestDelete(row.id) },
    ];
  };

  const renderLevel = (parentId: number | null, level: number): ReactNode => {
    const ids = childIds(index, parentId).filter((id) => visibleIds === null || visibleIds.has(id));
    if (ids.length === 0) return null;
    return (
      <ul
        role="list"
        id={parentId === null ? undefined : `category-children-${parentId}`}
        aria-labelledby={parentId === null ? "category-tree-label" : undefined}
        className={level === 1 ? "divide-y divide-border" : "border-t border-border"}
      >
        {ids.map((id) => {
          const row = index.byId.get(id) as AdminCategoryRow;
          const kids = childIds(index, id);
          const isOpen = visibleIds !== null || expanded.has(id);
          const Icon = categoryIcon(row.iconKey);
          const total = totals.get(id) ?? 0;
          const dragging = drag?.started && drag.id === id;
          const over = drag?.started && drag.target && !drag.target.noop && drag.target.overId === id ? drag.target : null;
          const lineColor = over?.problem ? "bg-danger" : "bg-brand-600";
          return (
            <li key={id}>
              <div
                data-category-row={id}
                style={indentStyle(level)}
                className={`relative flex min-h-12 items-center gap-1 pe-1 sm:gap-2 sm:pe-2 ${dragging ? "opacity-50" : ""} ${
                  over?.indicator === "inside" ? (over.problem ? "bg-red-50 ring-2 ring-danger ring-inset" : "bg-brand-50 ring-2 ring-brand-600 ring-inset") : ""
                } ${target?.kind === "edit" && target.id === id ? "bg-brand-50/60" : ""}`}
              >
                {over && over.indicator !== "inside" && (
                  <span
                    aria-hidden="true"
                    style={{ insetInlineStart: `${0.25 + (over.level - 1) * INDENT}rem` }}
                    className={`pointer-events-none absolute end-0 h-0.5 rounded-full ${lineColor} ${over.indicator === "before" ? "top-0" : "bottom-0"}`}
                  />
                )}
                <button
                  type="button"
                  data-category-handle={id}
                  aria-label={t("handle", { name: row.name })}
                  aria-describedby="category-dnd-hint"
                  title={t("handleHint")}
                  disabled={visibleIds !== null}
                  onKeyDown={(event) => onHandleKeyDown(event, id)}
                  onPointerDown={(event) => onHandlePointerDown(event, id)}
                  onPointerMove={onHandlePointerMove}
                  onPointerUp={onHandlePointerUp}
                  onPointerCancel={() => updateDrag(null)}
                  className="flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700 active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
                >
                  <GripVertical aria-hidden="true" className="size-4" />
                </button>
                {kids.length > 0 ? (
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? `category-children-${id}` : undefined}
                    aria-label={isOpen ? t("collapse", { name: row.name }) : t("expand", { name: row.name })}
                    onClick={() => toggle(id)}
                    disabled={visibleIds !== null}
                    className="flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700 disabled:opacity-60"
                  >
                    <ChevronRight aria-hidden="true" className={`size-4 transition-transform ${isOpen ? "rotate-90" : "rtl:rotate-180"}`} />
                  </button>
                ) : (
                  <span aria-hidden="true" className="size-8 shrink-0" />
                )}
                <span aria-hidden="true" className="hidden size-8 shrink-0 items-center justify-center overflow-hidden rounded-xs border border-border bg-surface-muted text-muted-foreground sm:flex">
                  {row.thumbUrl || row.imageUrl ? (
                    <Image src={row.thumbUrl ?? row.imageUrl ?? ""} alt="" width={32} height={32} unoptimized={Boolean(row.thumbUrl)} className="size-8 object-cover" />
                  ) : Icon ? (
                    <Icon className="size-4" />
                  ) : (
                    <Folder className="size-4" />
                  )}
                </span>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => openEditor(id)}
                    lang={row.nameLocale ?? undefined}
                    className={`min-w-0 truncate rounded-xs text-start text-sm hover:text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 ${level === 1 ? "font-semibold" : ""} ${
                      row.isActive && !hiddenByParent.has(id) ? "text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {row.name}
                  </button>
                  {!row.isActive && <StatusBadge tone="neutral">{t("hidden")}</StatusBadge>}
                  {hiddenByParent.has(id) && (
                    <StatusBadge tone="neutral" dot={false}>
                      {t("hiddenByParent")}
                    </StatusBadge>
                  )}
                </div>
                <span title={t("productsTitle", { direct: row.directProducts, total })} className="hidden shrink-0 text-xs text-muted-foreground tabular-nums md:inline">
                  {t("products", { count: total })}
                </span>
                <TranslationDots statuses={row.statuses} className="shrink-0" />
                <RowActionsMenu actions={rowActions(row)} rowLabel={row.name} />
              </div>
              {kids.length > 0 && isOpen && renderLevel(id, level + 1)}
            </li>
          );
        })}
      </ul>
    );
  };

  const moving = moveRow !== null ? index.byId.get(moveRow) : undefined;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-[1_1_14rem]">
          <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder={t("filterPlaceholder")}
            aria-label={t("filterLabel")}
            className={`${inputClassName} ps-9`}
          />
        </div>
        <Button size="md" icon={ChevronsUpDown} onClick={() => saveExpanded(new Set(items.filter((row) => childIds(index, row.id).length > 0).map((row) => row.id)))}>
          <span className="hidden sm:inline">{t("expandAll")}</span>
          <span className="sr-only sm:hidden">{t("expandAll")}</span>
        </Button>
        <Button size="md" icon={ChevronsDownUp} onClick={() => saveExpanded(new Set())}>
          <span className="hidden sm:inline">{t("collapseAll")}</span>
          <span className="sr-only sm:hidden">{t("collapseAll")}</span>
        </Button>
        <Button variant="primary" icon={Plus} onClick={() => openNew(null)}>
          {t("add")}
        </Button>
      </div>

      <p id="category-dnd-hint" className="text-xs text-muted-foreground">
        {t("dndHint")}
      </p>

      <div className="overflow-hidden rounded-md border border-border bg-surface" aria-busy={drag?.started || undefined}>
        <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-muted px-3 py-2 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <FolderTree aria-hidden="true" className="size-3.5" />
            <span id="category-tree-label">{t("treeLabel")}</span>
          </span>
          <span>{t("count", { count: items.length })}</span>
        </div>
        {items.length === 0 ? (
          <EmptyState
            icon={FolderTree}
            title={t("empty.title")}
            description={t("empty.description")}
            action={
              <Button variant="primary" icon={Plus} onClick={() => openNew(null)}>
                {t("add")}
              </Button>
            }
          />
        ) : visibleIds !== null && visibleIds.size === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t("noMatches", { query: filter.trim() })}</p>
        ) : (
          renderLevel(null, 1)
        )}
      </div>

      <p className="sr-only" aria-live="assertive">
        {announcement}
      </p>
      {dragStatus && (
        <p
          role="status"
          className={`pointer-events-none fixed bottom-4 start-1/2 z-[60] max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded-md px-3 py-2 text-sm shadow-lg rtl:translate-x-1/2 ${
            dragStatus.ok ? "bg-foreground text-background" : "bg-danger text-danger-foreground"
          }`}
        >
          {dragStatus.text}
        </p>
      )}

      {target && (
        <CategoryEditorDrawer
          target={target}
          rows={items}
          tree={pickerTree}
          onClose={closeEditor}
          onSaved={(id, created) => {
            if (created) openEditor(id);
            router.refresh();
          }}
          onDelete={(id) => void requestDelete(id)}
          onChanged={() => router.refresh()}
        />
      )}
      {moving && (
        <MoveCategoryDialog row={moving} index={index} rows={items} tree={pickerTree} onClose={() => setMoveRow(null)} onMove={(parentId, position) => commitMove(moving.id, parentId, position)} />
      )}
      {blocked && (
        <DeleteBlockedDialog
          block={blocked}
          onClose={() => setBlocked(null)}
          onHide={async () => {
            await setActive(blocked.id, false);
          }}
        />
      )}
      {dialog}
    </div>
  );
}
