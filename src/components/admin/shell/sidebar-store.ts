import { create } from "zustand";

/** localStorage key of the desktop sidebar state ("1" = collapsed to the icon rail). */
export const ADMIN_SIDEBAR_STORAGE_KEY = "admin:sidebar-collapsed";

interface AdminSidebarState {
  /** Desktop (lg+) sidebar shows icons only. Persisted per browser. */
  collapsed: boolean;
  /** Phone / tablet (< lg) navigation drawer. Transient. */
  drawerOpen: boolean;
  setCollapsed: (collapsed: boolean) => void;
  openDrawer: () => void;
  closeDrawer: () => void;
}

function writeStoredCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(ADMIN_SIDEBAR_STORAGE_KEY, collapsed ? "1" : "0");
  } catch {
    // Storage blocked (private mode, quota): the choice lasts until reload.
  }
}

/** The stored desktop sidebar state; false when nothing is stored or storage is unavailable. */
export function readStoredCollapsed(): boolean {
  try {
    return window.localStorage.getItem(ADMIN_SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Admin shell UI state. Starts expanded on the server and the first client
 * render (no hydration mismatch); AdminFrame applies the stored value after mount.
 */
export const useAdminSidebarStore = create<AdminSidebarState>()((set) => ({
  collapsed: false,
  drawerOpen: false,
  setCollapsed: (collapsed) => {
    set({ collapsed });
    writeStoredCollapsed(collapsed);
  },
  openDrawer: () => set({ drawerOpen: true }),
  closeDrawer: () => set({ drawerOpen: false }),
}));
