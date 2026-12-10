"use client";

import { ArrowLeft, ChevronRight, Menu, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { CitySelector } from "@/components/layout/CitySelector";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { Link, usePathname } from "@/i18n/navigation";
import type { CategoryNode } from "@/lib/i18n-db";
import { useUiStore } from "@/stores/ui";

const MENU_ID = "catalog-menu";

type Props = {
  /** Full category tree (roots → second level → leaves). */
  tree: CategoryNode[];
};

/**
 * "Catalog" button + mega-menu. Desktop: full-width overlay under the header
 * with the two roots and their second-level categories on the left and the
 * leaves of the active entry on the right. Mobile: full-screen drawer with
 * drill-down and a back button. Opened/closed through the shared UI store so
 * the mobile tab bar can trigger it too.
 */
export function CatalogMenu({ tree }: Props) {
  const t = useTranslations("catalog");
  const open = useUiStore((state) => state.catalogOpen);
  const toggle = useUiStore((state) => state.toggleCatalog);
  const close = useUiStore((state) => state.closeCatalog);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const pathname = usePathname();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // Close when the route changes.
  useEffect(() => {
    close();
  }, [pathname, close]);

  // Escape closes (and returns focus to the trigger); outside pointer closes.
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        triggerRef.current?.focus();
      }
    }
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close();
    }
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [open, close]);

  // Lock body scroll while the mobile drawer is open.
  useEffect(() => {
    if (!open || isDesktop) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open, isDesktop]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={open ? MENU_ID : undefined}
        aria-haspopup="dialog"
        className="hidden h-11 shrink-0 items-center gap-2 rounded-md bg-brand-700 px-4 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 md:inline-flex"
      >
        {open ? <X aria-hidden="true" className="size-5" /> : <Menu aria-hidden="true" className="size-5" />}
        <span className="whitespace-nowrap">{t("title")}</span>
      </button>

      {open &&
        (isDesktop ? (
          <DesktopPanel tree={tree} panelRef={panelRef} />
        ) : (
          <MobileDrawer tree={tree} panelRef={panelRef} onClose={close} />
        ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Desktop overlay
// ---------------------------------------------------------------------------

function DesktopPanel({ tree, panelRef }: { tree: CategoryNode[]; panelRef: React.RefObject<HTMLDivElement | null> }) {
  const t = useTranslations("catalog");
  const [activeId, setActiveId] = useState<number | null>(tree[0]?.id ?? null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);

  const byId = new Map<number, CategoryNode>();
  for (const root of tree) {
    byId.set(root.id, root);
    for (const child of root.children) byId.set(child.id, child);
  }
  const active = activeId !== null ? byId.get(activeId) : undefined;
  /** Columns shown on the right: a root shows one column per second-level child; a second-level node shows itself. */
  const columns = active ? (active.parentId === null ? active.children : [active]) : [];

  useEffect(() => {
    leftRef.current?.querySelector<HTMLAnchorElement>("a")?.focus();
  }, []);

  function moveFocus(container: HTMLElement | null, delta: number) {
    if (!container) return;
    const links = Array.from(container.querySelectorAll<HTMLAnchorElement>("a[data-nav]"));
    const index = links.findIndex((link) => link === document.activeElement);
    const next = links[(index + delta + links.length) % links.length];
    next?.focus();
  }

  function handleLeftKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(leftRef.current, event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      rightRef.current?.querySelector<HTMLAnchorElement>("a[data-nav]")?.focus();
    }
  }

  function handleRightKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(rightRef.current, event.key === "ArrowDown" ? 1 : -1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      leftRef.current?.querySelector<HTMLAnchorElement>(`a[data-id="${activeId}"]`)?.focus();
    }
  }

  const leftItem = (node: CategoryNode, isRoot: boolean) => (
    <Link
      href={`/c/${node.slug}`}
      data-nav
      data-id={node.id}
      onMouseEnter={() => setActiveId(node.id)}
      onFocus={() => setActiveId(node.id)}
      aria-current={activeId === node.id ? "true" : undefined}
      className={`flex items-center justify-between gap-2 rounded-sm px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700 ${
        isRoot ? "font-bold" : "ps-6 text-foreground/90"
      } ${activeId === node.id ? "bg-brand-50 text-brand-700" : "hover:bg-surface-muted"}`}
    >
      <span className="min-w-0 wrap-break-word">{node.name}</span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground rtl:rotate-180" />
    </Link>
  );

  return (
    <div
      id={MENU_ID}
      ref={panelRef}
      role="dialog"
      aria-label={t("menuLabel")}
      className="absolute inset-x-0 top-full z-40 border-t border-border bg-surface shadow-xl"
    >
      <div className="mx-auto grid max-w-7xl grid-cols-[16rem_1fr] px-4">
        <div
          ref={leftRef}
          onKeyDown={handleLeftKeyDown}
          className="max-h-[70vh] overflow-y-auto border-e border-border py-3 pe-3"
          aria-label={t("sections")}
        >
          {tree.map((root) => (
            <div key={root.id} className="mb-2">
              {leftItem(root, true)}
              {root.children.map((child) => (
                <div key={child.id}>{leftItem(child, false)}</div>
              ))}
            </div>
          ))}
        </div>

        <div ref={rightRef} onKeyDown={handleRightKeyDown} className="max-h-[70vh] overflow-y-auto p-5">
          {active && (
            <>
              <div className="mb-4 flex items-baseline gap-4">
                <h2 className="text-xl font-bold">{active.name}</h2>
                <Link
                  href={`/c/${active.slug}`}
                  data-nav
                  className="text-sm text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                >
                  {t("allIn", { category: active.name })}
                </Link>
              </div>
              <div className="grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-3 xl:grid-cols-4">
                {columns.map((column) => (
                  <section key={column.id} aria-labelledby={`catalog-col-${column.id}`}>
                    <h3 id={`catalog-col-${column.id}`} className="mb-2 text-sm font-semibold">
                      <Link
                        href={`/c/${column.slug}`}
                        data-nav
                        className="hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                      >
                        {column.name}
                      </Link>
                    </h3>
                    <ul className="space-y-1">
                      {column.children.map((leaf) => (
                        <li key={leaf.id}>
                          <Link
                            href={`/c/${leaf.slug}`}
                            data-nav
                            className="block rounded-sm py-0.5 text-sm text-muted-foreground hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
                          >
                            {leaf.name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Mobile drawer with drill-down
// ---------------------------------------------------------------------------

function MobileDrawer({
  tree,
  panelRef,
  onClose,
}: {
  tree: CategoryNode[];
  panelRef: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
  const t = useTranslations("catalog");
  const [path, setPath] = useState<CategoryNode[]>([]);
  const listRef = useRef<HTMLUListElement>(null);
  const current = path[path.length - 1];
  const items = current ? current.children : tree;

  // Focus the first item whenever the level changes.
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>("a, button")?.focus();
  }, [path]);

  return (
    <div
      id={MENU_ID}
      ref={panelRef}
      role="dialog"
      aria-modal="true"
      aria-label={t("menuLabel")}
      // The drawer renders inside the sticky header (its own stacking context), so the mobile tab bar
      // (fixed, 53 px + the safe area) paints over its bottom edge: keep the footer above it.
      className="fixed inset-0 z-50 flex flex-col bg-surface pb-[calc(3.5rem+env(safe-area-inset-bottom))]"
    >
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-2">
        {path.length > 0 ? (
          <button
            type="button"
            onClick={() => setPath((p) => p.slice(0, -1))}
            aria-label={t("back")}
            className="rounded-sm p-2 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700"
          >
            <ArrowLeft aria-hidden="true" className="size-5 rtl:rotate-180" />
          </button>
        ) : (
          <span className="w-9" aria-hidden="true" />
        )}
        <h2 className="line-clamp-2 min-w-0 flex-1 text-center text-base leading-tight font-bold wrap-break-word">{current?.name ?? t("title")}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("close")}
          className="rounded-sm p-2 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand-700"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>

      <ul ref={listRef} className="flex-1 overflow-y-auto py-2">
        {current && (
          <li>
            <Link
              href={`/c/${current.slug}`}
              className="flex items-center px-4 py-3 text-sm font-semibold text-brand-700 hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700"
            >
              {t("allIn", { category: current.name })}
            </Link>
          </li>
        )}
        {items.map((node) => (
          <li key={node.id}>
            {node.children.length > 0 ? (
              <button
                type="button"
                onClick={() => setPath((p) => [...p, node])}
                className="flex w-full items-center justify-between px-4 py-3 text-start text-sm hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700"
              >
                <span className={path.length === 0 ? "font-bold" : ""}>{node.name}</span>
                <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground rtl:rotate-180" />
              </button>
            ) : (
              <Link
                href={`/c/${node.slug}`}
                className="flex items-center px-4 py-3 text-sm hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700"
              >
                {node.name}
              </Link>
            )}
          </li>
        ))}
      </ul>

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border px-4 py-3">
        <CitySelector />
        <LanguageSwitcher tone="light" size="sm" placement="above" />
      </div>
    </div>
  );
}
