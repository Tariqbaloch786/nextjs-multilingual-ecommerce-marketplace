"use client";

import { useTranslations } from "next-intl";
import { useEffect, type ReactNode } from "react";
import type { AdminShellUser } from "./AdminUserMenu";
import { AdminMobileDrawer, AdminSidebar } from "./Sidebar";
import { readStoredCollapsed, useAdminSidebarStore } from "./sidebar-store";
import { AdminTopBar } from "./TopBar";

/** Id of the admin <main>; the skip link targets it. */
export const ADMIN_MAIN_ID = "admin-main";

/**
 * Admin page frame: skip link, desktop sidebar (lg+), mobile drawer, top bar
 * and the content area. Rendered by src/app/[locale]/admin/layout.tsx with a
 * plain user DTO; pages render inside <main>.
 */
export function AdminFrame({ user, children }: { user: AdminShellUser; children: ReactNode }) {
  const t = useTranslations("admin.shell");

  // Apply the stored sidebar state after hydration (the server always renders it expanded).
  useEffect(() => {
    if (readStoredCollapsed()) useAdminSidebarStore.setState({ collapsed: true });
  }, []);

  return (
    <div className="flex min-h-dvh bg-surface-muted text-foreground print:block print:min-h-0 print:bg-surface">
      <a
        href={`#${ADMIN_MAIN_ID}`}
        className="sr-only rounded-sm bg-brand-700 px-4 py-2 text-sm font-semibold text-brand-foreground focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-[70] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 print:hidden"
      >
        {t("skipToContent")}
      </a>
      <AdminSidebar role={user.role} />
      <div className="flex min-w-0 flex-1 flex-col">
        <AdminTopBar user={user} />
        <main id={ADMIN_MAIN_ID} tabIndex={-1} className="min-w-0 flex-1 px-4 py-4 focus:outline-none md:px-6 md:py-6 print:p-0">
          <div className="mx-auto w-full max-w-screen-2xl min-w-0">{children}</div>
        </main>
      </div>
      <AdminMobileDrawer role={user.role} />
    </div>
  );
}
