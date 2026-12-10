"use client";

import { Menu } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { AdminLocaleSwitcher } from "./AdminLocaleSwitcher";
import { AdminSearch } from "./AdminSearch";
import { AdminUserMenu, type AdminShellUser } from "./AdminUserMenu";
import { ADMIN_DRAWER_ID } from "./Sidebar";
import { useAdminSidebarStore } from "./sidebar-store";

/**
 * Sticky admin top bar. Phones: menu, title, search icon, language, avatar.
 * md+: the search field fills the middle; the menu button disappears at lg
 * where the sidebar is always visible.
 */
export function AdminTopBar({ user }: { user: AdminShellUser }) {
  const t = useTranslations("admin.shell");
  const drawerOpen = useAdminSidebarStore((state) => state.drawerOpen);
  const openDrawer = useAdminSidebarStore((state) => state.openDrawer);

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-1.5 border-b border-border bg-surface px-4 sm:gap-2 md:h-16 md:gap-3 md:px-6 print:hidden">
      <button
        type="button"
        onClick={openDrawer}
        aria-label={t("openMenu")}
        aria-haspopup="dialog"
        aria-expanded={drawerOpen}
        aria-controls={drawerOpen ? ADMIN_DRAWER_ID : undefined}
        className="-ms-2 flex size-10 shrink-0 items-center justify-center rounded-sm hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 lg:hidden"
      >
        <Menu aria-hidden="true" className="size-5" />
      </button>
      <Link
        href="/admin"
        className="line-clamp-2 min-w-0 flex-1 rounded-xs text-sm leading-tight font-bold wrap-break-word focus-visible:outline-2 sm:text-base focus-visible:outline-offset-2 focus-visible:outline-brand-700 md:hidden"
      >
        {t("title")}
      </Link>
      <div className="flex shrink-0 md:min-w-0 md:flex-1">
        <AdminSearch isAdmin={user.role === "ADMIN"} />
      </div>
      <AdminLocaleSwitcher />
      <AdminUserMenu user={user} />
    </header>
  );
}
