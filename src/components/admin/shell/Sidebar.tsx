"use client";

import {
  Boxes,
  ChevronDown,
  FolderTree,
  GalleryHorizontalEnd,
  History,
  Languages,
  LayoutDashboard,
  MapPin,
  MessageCircleQuestionMark,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShoppingBag,
  SlidersHorizontal,
  Star,
  Tag,
  TicketPercent,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { useAdminStoreName } from "@/components/admin/settings/StoreNamesProvider";
import { focusedElement, trapTabKey } from "@/components/auth/focus-trap";
import { Link, usePathname } from "@/i18n/navigation";
import type { StaffRole } from "@/lib/admin/roles";
import { adminNavFor, isSectionActive, type AdminNavGroupKey, type AdminSection, type AdminSectionKey } from "./nav";
import { useAdminSidebarStore } from "./sidebar-store";

const SECTION_ICONS: Record<AdminSectionKey, LucideIcon> = {
  dashboard: LayoutDashboard,
  categories: FolderTree,
  products: Package,
  brands: Tag,
  attributes: SlidersHorizontal,
  banners: GalleryHorizontalEnd,
  orders: ShoppingBag,
  customers: Users,
  reviews: Star,
  questions: MessageCircleQuestionMark,
  pickupPoints: MapPin,
  promoCodes: TicketPercent,
  translations: Languages,
  settings: Settings,
  audit: History,
};

const GROUP_ICONS: Record<AdminNavGroupKey, LucideIcon> = { catalog: Boxes };

/** Id of the mobile drawer panel (the top bar's menu button controls it). */
export const ADMIN_DRAWER_ID = "admin-nav-drawer";

const focusRing = "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-700";
const itemBase = `flex min-h-10 w-full items-center gap-3 rounded-sm px-3 py-2 text-start text-sm font-medium ${focusRing}`;
const itemIdle = "text-foreground hover:bg-surface-muted";
const itemActive = "bg-brand-50 text-brand-800";

type NavProps = {
  role: StaffRole;
  /** Icon rail (desktop collapsed): labels become visually hidden, groups are flattened. */
  collapsed?: boolean;
  /** Called after a link is chosen (the drawer closes itself). */
  onNavigate?: () => void;
};

function NavLink({ section, collapsed, nested, onNavigate }: { section: AdminSection; collapsed: boolean; nested?: boolean; onNavigate?: () => void }) {
  const t = useTranslations("admin.nav");
  const pathname = usePathname();
  const active = isSectionActive(pathname, section);
  const Icon = SECTION_ICONS[section.key];
  const label = t(section.key);
  return (
    <Link
      href={section.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      // Collapsed rail: the visible label is gone, so the native tooltip names the icon.
      title={collapsed ? label : undefined}
      className={`${itemBase} ${active ? itemActive : itemIdle} ${collapsed ? "justify-center px-0" : nested ? "ps-9" : ""}`}
    >
      <Icon aria-hidden="true" className={`size-5 shrink-0 ${active ? "text-brand-700" : "text-muted-foreground"}`} />
      <span className={collapsed ? "sr-only" : "min-w-0 flex-1 truncate"}>{label}</span>
    </Link>
  );
}

function NavGroup({ groupKey, sections, onNavigate }: { groupKey: AdminNavGroupKey; sections: AdminSection[]; onNavigate?: () => void }) {
  const t = useTranslations("admin.nav");
  const pathname = usePathname();
  const containsActive = sections.some((section) => isSectionActive(pathname, section));
  const [open, setOpen] = useState(containsActive);
  const listId = useId();
  const Icon = GROUP_ICONS[groupKey];

  // Navigating into the group (search result, link on a page) opens it.
  useEffect(() => {
    if (containsActive) setOpen(true);
  }, [containsActive]);

  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={listId}
        className={`${itemBase} ${itemIdle}`}
      >
        <Icon aria-hidden="true" className={`size-5 shrink-0 ${containsActive ? "text-brand-700" : "text-muted-foreground"}`} />
        <span className="min-w-0 flex-1 truncate">{t(groupKey)}</span>
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      <ul id={listId} hidden={!open} className="mt-0.5 space-y-0.5">
        {sections.map((section) => (
          <li key={section.key}>
            <NavLink section={section} collapsed={false} nested onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    </li>
  );
}

/** The role's sections as a list of links (used by the desktop sidebar and the mobile drawer). */
export function AdminNavList({ role, collapsed = false, onNavigate }: NavProps) {
  const entries = adminNavFor(role);
  return (
    <ul className="space-y-0.5">
      {entries.map((entry) => {
        if (entry.kind === "link") {
          return (
            <li key={entry.section.key}>
              <NavLink section={entry.section} collapsed={collapsed} onNavigate={onNavigate} />
            </li>
          );
        }
        if (collapsed) {
          // The rail has no room for a disclosure: show the group's sections between separators.
          return (
            <li key={entry.key}>
              <ul className="space-y-0.5 border-y border-border py-1">
                {entry.sections.map((section) => (
                  <li key={section.key}>
                    <NavLink section={section} collapsed onNavigate={onNavigate} />
                  </li>
                ))}
              </ul>
            </li>
          );
        }
        return <NavGroup key={entry.key} groupKey={entry.key} sections={entry.sections} onNavigate={onNavigate} />;
      })}
    </ul>
  );
}

/** Store name + "Admin panel", linking to the dashboard. */
function Brand({ compact = false }: { compact?: boolean }) {
  const t = useTranslations("admin.shell");
  const storeName = useAdminStoreName();
  return (
    <Link
      href="/admin"
      aria-label={t("home")}
      title={compact ? t("home") : undefined}
      className={`flex min-w-0 items-center gap-2 rounded-sm ${focusRing} focus-visible:outline-offset-2`}
    >
      <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-brand-700 text-sm font-extrabold text-brand-foreground">
        {Array.from(storeName)[0] ?? ""}
      </span>
      {!compact && (
        <span aria-hidden="true" className="min-w-0 leading-tight">
          <span className="block truncate text-sm font-bold">{storeName}</span>
          <span className="block truncate text-xs text-muted-foreground">{t("title")}</span>
        </span>
      )}
    </Link>
  );
}

/**
 * Desktop sidebar (lg and up): sticky full-height column, collapsible to an
 * icon rail; the choice is stored in localStorage (sidebar-store.ts).
 */
export function AdminSidebar({ role }: { role: StaffRole }) {
  const t = useTranslations("admin");
  const collapsed = useAdminSidebarStore((state) => state.collapsed);
  const setCollapsed = useAdminSidebarStore((state) => state.setCollapsed);
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const toggleLabel = collapsed ? t("shell.expandSidebar") : t("shell.collapseSidebar");

  return (
    <div
      className={`sticky top-0 hidden h-dvh shrink-0 flex-col border-e border-border bg-surface transition-[width] duration-200 motion-reduce:transition-none lg:flex print:hidden ${
        collapsed ? "w-18" : "w-64"
      }`}
    >
      <div className={`flex h-16 shrink-0 items-center border-b border-border ${collapsed ? "justify-center px-2" : "px-4"}`}>
        <Brand compact={collapsed} />
      </div>
      <nav aria-label={t("nav.label")} className="min-h-0 flex-1 overflow-y-auto p-2">
        <AdminNavList role={role} collapsed={collapsed} />
      </nav>
      <div className="shrink-0 border-t border-border p-2">
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-pressed={collapsed}
          title={collapsed ? toggleLabel : undefined}
          className={`${itemBase} ${itemIdle} ${collapsed ? "justify-center px-0" : ""}`}
        >
          <ToggleIcon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground rtl:-scale-x-100" />
          <span className={collapsed ? "sr-only" : "min-w-0 flex-1 truncate"}>{toggleLabel}</span>
        </button>
      </div>
    </div>
  );
}

/**
 * Navigation drawer below lg: a modal dialog sliding in from the inline
 * start. Focus moves to Close, Tab stays inside, Escape / backdrop / a link /
 * a route change close it, and focus returns to the control that opened it.
 */
export function AdminMobileDrawer({ role }: { role: StaffRole }) {
  const t = useTranslations("admin");
  const open = useAdminSidebarStore((state) => state.drawerOpen);
  const close = useAdminSidebarStore((state) => state.closeDrawer);
  const pathname = usePathname();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const returnFocus = focusedElement();
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const wide = window.matchMedia("(min-width: 1024px)");
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      trapTabKey(event, panelRef.current);
    }
    // Growing past lg hides the drawer (lg:hidden); close it so the page scrolls again.
    function handleWide() {
      if (wide.matches) close();
    }
    document.addEventListener("keydown", handleKeyDown);
    wide.addEventListener("change", handleWide);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      wide.removeEventListener("change", handleWide);
      if (returnFocus?.isConnected) returnFocus.focus();
    };
  }, [open, close]);

  // Any navigation (link in the drawer, back button) closes it.
  useEffect(() => {
    if (useAdminSidebarStore.getState().drawerOpen) close();
  }, [pathname, close]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div aria-hidden="true" onClick={close} className="absolute inset-0 bg-black/40" />
      <div
        ref={panelRef}
        id={ADMIN_DRAWER_ID}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="absolute inset-y-0 start-0 flex w-72 max-w-[85vw] flex-col bg-surface shadow-xl"
      >
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border ps-4 pe-2">
          <h2 id={titleId} className="min-w-0 truncate text-base font-bold">
            {t("shell.title")}
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={close}
            aria-label={t("shell.closeMenu")}
            className={`flex size-10 shrink-0 items-center justify-center rounded-sm hover:bg-surface-muted ${focusRing}`}
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        <nav aria-label={t("nav.label")} className="min-h-0 flex-1 overflow-y-auto p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
          <AdminNavList role={role} onNavigate={close} />
        </nav>
      </div>
    </div>
  );
}
