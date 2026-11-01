"use client";

import { ChevronDown, ChevronRight, Search, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type Ref } from "react";
import { findPath, flattenTree, searchTree, splitMatch, type CategoryTreeNode, type FlatTreeNode } from "@/components/admin/ui/tree-utils";
import { usePopover } from "@/components/admin/ui/use-popover";

/**
 * Single-select category picker: a button that shows the selected path
 * ("Clothing › Women › Dresses") and opens an in-flow panel with a search box
 * and an ARIA tree (Up/Down, Right = expand / first child, Left = collapse /
 * parent, Home/End, Enter/Space = choose, Escape = close, typing jumps to the
 * search box). Search is case- and accent-insensitive and keeps the ancestors
 * of every match visible.
 *
 * Data comes in as props (`tree` of { id, name, children }) — load it on the
 * server and pass it down. `leafOnly` allows only leaves (products);
 * `disabledIds` blocks e.g. a category's own subtree when picking its parent
 * (see `subtreeIds`), `maxLevel` limits the depth (parents of a 3-level tree
 * → maxLevel 2).
 */
export interface CategoryTreePickerProps {
  tree: readonly CategoryTreeNode[];
  value: number | null;
  onChange: (id: number | null) => void;
  leafOnly?: boolean;
  disabledIds?: readonly number[];
  maxLevel?: number;
  /** Shows a "Clear" action (value → null). */
  allowClear?: boolean;
  placeholder?: string;
  id?: string;
  /** id of the visible label (the button's name = label + current path). */
  labelledBy?: string;
  describedBy?: string;
  invalid?: boolean;
  disabled?: boolean;
  onBlur?: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}

function Highlighted({ text, query }: { text: string; query: string }) {
  const parts = splitMatch(text, query);
  if (!parts) return <>{text}</>;
  return (
    <>
      {parts[0]}
      <mark className="rounded-xs bg-amber-100 text-foreground">{parts[1]}</mark>
      {parts[2]}
    </>
  );
}

export function CategoryTreePicker({
  tree,
  value,
  onChange,
  leafOnly = false,
  disabledIds = [],
  maxLevel,
  allowClear = false,
  placeholder,
  id,
  labelledBy,
  describedBy,
  invalid = false,
  disabled = false,
  onBlur,
  buttonRef,
}: CategoryTreePickerProps) {
  const t = useTranslations("admin.tree");
  const baseId = useId();
  const buttonId = id ?? `${baseId}-button`;
  const valueId = `${baseId}-value`;
  const popover = usePopover<HTMLButtonElement>();
  const searchRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef(new Map<number, HTMLLIElement>());
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set(findPath(tree, value)?.slice(0, -1).map((node) => node.id) ?? []));
  const [activeId, setActiveId] = useState<number | null>(value);

  const flat = useMemo(() => flattenTree(tree), [tree]);
  const search = useMemo(() => searchTree(tree, query), [tree, query]);
  const path = findPath(tree, value);
  const disabledSet = useMemo(() => new Set(disabledIds), [disabledIds]);

  const isSelectable = (entry: FlatTreeNode) =>
    !disabledSet.has(entry.node.id) && (!leafOnly || entry.isLeaf) && (maxLevel === undefined || entry.level <= maxLevel);

  const visible: FlatTreeNode[] = useMemo(() => {
    if (search) return flat.filter((entry) => search.visible.has(entry.node.id));
    return flat.filter((entry) => entry.path.slice(0, -1).every((ancestor) => expanded.has(ancestor)));
  }, [flat, search, expanded]);

  const focusable = visible.some((entry) => entry.node.id === activeId) ? activeId : (visible[0]?.node.id ?? null);

  useEffect(() => {
    if (popover.open) requestAnimationFrame(() => searchRef.current?.focus());
    else setQuery("");
  }, [popover.open]);

  const setButtonRef = (element: HTMLButtonElement | null) => {
    popover.triggerRef.current = element;
    if (typeof buttonRef === "function") buttonRef(element);
    else if (buttonRef) buttonRef.current = element;
  };

  const focusItem = (nodeId: number | null | undefined) => {
    if (nodeId === null || nodeId === undefined) return;
    setActiveId(nodeId);
    requestAnimationFrame(() => itemRefs.current.get(nodeId)?.focus());
  };

  const toggleExpanded = (nodeId: number, open?: boolean) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (open ?? !next.has(nodeId)) next.add(nodeId);
      else next.delete(nodeId);
      return next;
    });

  const choose = (entry: FlatTreeNode) => {
    if (!isSelectable(entry)) {
      if (!entry.isLeaf && !search) toggleExpanded(entry.node.id);
      return;
    }
    onChange(entry.node.id);
    setActiveId(entry.node.id);
    popover.close(true);
  };

  function onItemKeyDown(event: ReactKeyboardEvent<HTMLLIElement>, entry: FlatTreeNode, index: number) {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const backward = rtl ? "ArrowRight" : "ArrowLeft";
    const isOpen = search !== null || expanded.has(entry.node.id);
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        focusItem(visible[Math.min(visible.length - 1, index + 1)]?.node.id);
        return;
      case "ArrowUp":
        event.preventDefault();
        if (index === 0) searchRef.current?.focus();
        else focusItem(visible[index - 1]?.node.id);
        return;
      case "Home":
        event.preventDefault();
        focusItem(visible[0]?.node.id);
        return;
      case "End":
        event.preventDefault();
        focusItem(visible[visible.length - 1]?.node.id);
        return;
      case forward:
        event.preventDefault();
        if (entry.isLeaf) return;
        if (!isOpen) toggleExpanded(entry.node.id, true);
        else focusItem(entry.node.children?.[0]?.id);
        return;
      case backward:
        event.preventDefault();
        if (!entry.isLeaf && isOpen && search === null) toggleExpanded(entry.node.id, false);
        else focusItem(entry.parentId);
        return;
      case "Enter":
      case " ":
        event.preventDefault();
        choose(entry);
        return;
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          setQuery((current) => current + event.key);
          searchRef.current?.focus();
        }
    }
  }

  return (
    <div className="min-w-0" ref={popover.panelRef} onKeyDown={popover.panelKeyDown} onBlurCapture={popover.onBlurCapture}>
      <button
        ref={setButtonRef}
        id={buttonId}
        type="button"
        disabled={disabled}
        aria-haspopup="tree"
        aria-expanded={popover.open}
        aria-controls={popover.open ? popover.panelId : undefined}
        aria-labelledby={labelledBy ? `${labelledBy} ${valueId}` : undefined}
        aria-describedby={describedBy}
        onClick={popover.toggle}
        onBlur={onBlur}
        className={`flex min-h-10 w-full items-center gap-2 rounded-sm border bg-surface px-3 py-2 text-start text-sm focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-700 disabled:opacity-60 ${
          invalid ? "border-danger" : "border-border"
        }`}
      >
        <span id={valueId} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1">
          {path ? (
            path.map((node, index) => (
              <Fragment key={node.id}>
                {index > 0 && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground rtl:-scale-x-100" />}
                <span className={index === path.length - 1 ? "font-medium" : "text-muted-foreground"}>{node.name}</span>
              </Fragment>
            ))
          ) : (
            <span className="text-muted-foreground">{placeholder ?? t("placeholder")}</span>
          )}
        </span>
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground transition-transform ${popover.open ? "rotate-180" : ""}`} />
      </button>

      {popover.open && (
        <div id={popover.panelId} className="mt-1 rounded-md border border-border bg-surface shadow-sm">
          <div className="border-b border-border p-2">
            <label className="flex h-9 items-center gap-2 rounded-sm border border-border px-2 focus-within:outline-2 focus-within:outline-brand-700">
              <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="sr-only">{t("search")}</span>
              <input
                ref={searchRef}
                type="search"
                value={query}
                placeholder={t("search")}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowDown") {
                    event.preventDefault();
                    focusItem(visible.find((entry) => entry.node.id === value)?.node.id ?? visible[0]?.node.id);
                  } else if (event.key === "Enter") {
                    event.preventDefault();
                    const first = search ? visible.find((entry) => search.matches.has(entry.node.id) && isSelectable(entry)) : undefined;
                    if (first) choose(first);
                  }
                }}
                className="h-full min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
              />
            </label>
            {leafOnly && <p className="mt-1.5 text-xs text-muted-foreground">{t("leafOnlyHint")}</p>}
          </div>
          {visible.length === 0 ? (
            <p className="px-3 py-4 text-center text-sm text-muted-foreground">{t("noResults")}</p>
          ) : (
            <ul role="tree" aria-label={t("treeLabel")} className="max-h-72 overflow-y-auto p-1">
              {visible.map((entry, index) => {
                const selectable = isSelectable(entry);
                const isOpen = search !== null || expanded.has(entry.node.id);
                const selected = entry.node.id === value;
                return (
                  <li
                    key={entry.node.id}
                    ref={(element) => {
                      if (element) itemRefs.current.set(entry.node.id, element);
                      else itemRefs.current.delete(entry.node.id);
                    }}
                    role="treeitem"
                    aria-level={entry.level}
                    aria-setsize={entry.setSize}
                    aria-posinset={entry.posInSet}
                    aria-expanded={entry.isLeaf ? undefined : isOpen}
                    aria-selected={selectable ? selected : undefined}
                    aria-disabled={disabledSet.has(entry.node.id) || (maxLevel !== undefined && entry.level > maxLevel) || undefined}
                    tabIndex={entry.node.id === focusable ? 0 : -1}
                    onFocus={() => setActiveId(entry.node.id)}
                    onKeyDown={(event) => onItemKeyDown(event, entry, index)}
                    onClick={() => choose(entry)}
                    style={{ paddingInlineStart: `${(entry.level - 1) * 1.25 + 0.25}rem` }}
                    className={`flex cursor-pointer items-center gap-1 rounded-sm py-1.5 pe-2 text-sm outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 ${
                      selected ? "bg-brand-50 font-medium text-brand-800" : selectable ? "hover:bg-surface-muted" : "text-muted-foreground hover:bg-surface-muted"
                    }`}
                  >
                    {entry.isLeaf ? (
                      <span aria-hidden="true" className="size-5 shrink-0" />
                    ) : (
                      <span
                        aria-hidden="true"
                        onClick={(event) => {
                          event.stopPropagation();
                          if (!search) toggleExpanded(entry.node.id);
                        }}
                        className="flex size-5 shrink-0 items-center justify-center rounded-xs hover:bg-neutral-200"
                      >
                        <ChevronRight className={`size-3.5 transition-transform rtl:-scale-x-100 ${isOpen ? "rotate-90 rtl:-rotate-90" : ""}`} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate">
                      <Highlighted text={entry.node.name} query={query} />
                    </span>
                    {entry.node.inactive && <span className="shrink-0 rounded-xs bg-neutral-100 px-1.5 text-[11px] text-neutral-600">{t("inactive")}</span>}
                  </li>
                );
              })}
            </ul>
          )}
          {allowClear && value !== null && (
            <div className="border-t border-border p-1.5">
              <button
                type="button"
                onClick={() => {
                  onChange(null);
                  popover.close(true);
                }}
                className="flex items-center gap-1.5 rounded-sm px-2 py-1.5 text-sm text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-brand-700"
              >
                <X aria-hidden="true" className="size-4" />
                {t("clear")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
