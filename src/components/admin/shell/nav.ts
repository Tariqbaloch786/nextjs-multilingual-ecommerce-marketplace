/**
 * Admin sections, their URLs and who may see them (client- and server-safe).
 *
 * The sidebar renders `adminNavFor(role)`; labels are `admin.nav.<key>` (and
 * `admin.nav.catalog` for the group). Hiding a section here is cosmetic: the
 * page must still call requireAdminPage / requireStaffPage
 * (src/lib/admin/access.ts) and its actions the matching action guard.
 *
 * Feature pages live at these paths under src/app/[locale]/admin/.
 */
import type { StaffRole } from "@/lib/admin/roles";

export type AdminSectionKey =
  | "dashboard"
  | "categories"
  | "products"
  | "brands"
  | "attributes"
  | "banners"
  | "orders"
  | "customers"
  | "reviews"
  | "questions"
  | "pickupPoints"
  | "promoCodes"
  | "translations"
  | "settings"
  | "audit";

export type AdminNavGroupKey = "catalog";

export interface AdminSection {
  key: AdminSectionKey;
  /** Locale-less path for `Link` from @/i18n/navigation. */
  href: `/admin${string}`;
  /** Roles that see the section (and may open its pages). */
  roles: readonly StaffRole[];
  group?: AdminNavGroupKey;
}

const ALL_STAFF: readonly StaffRole[] = ["ADMIN", "SELLER"];
const ADMIN_ONLY: readonly StaffRole[] = ["ADMIN"];

/** Every section in sidebar order. */
export const ADMIN_SECTIONS: readonly AdminSection[] = [
  { key: "dashboard", href: "/admin", roles: ALL_STAFF },
  { key: "categories", href: "/admin/categories", roles: ADMIN_ONLY, group: "catalog" },
  { key: "products", href: "/admin/products", roles: ALL_STAFF, group: "catalog" },
  { key: "brands", href: "/admin/brands", roles: ADMIN_ONLY, group: "catalog" },
  { key: "attributes", href: "/admin/attributes", roles: ADMIN_ONLY, group: "catalog" },
  { key: "banners", href: "/admin/banners", roles: ADMIN_ONLY },
  { key: "orders", href: "/admin/orders", roles: ALL_STAFF },
  { key: "customers", href: "/admin/customers", roles: ADMIN_ONLY },
  { key: "reviews", href: "/admin/reviews", roles: ALL_STAFF },
  { key: "questions", href: "/admin/questions", roles: ALL_STAFF },
  { key: "pickupPoints", href: "/admin/pickup-points", roles: ADMIN_ONLY },
  { key: "promoCodes", href: "/admin/promo-codes", roles: ADMIN_ONLY },
  { key: "translations", href: "/admin/translations", roles: ALL_STAFF },
  { key: "settings", href: "/admin/settings", roles: ADMIN_ONLY },
  // Sellers see only their own entries (src/lib/admin/audit-queries.ts).
  { key: "audit", href: "/admin/audit", roles: ALL_STAFF },
];

/** Detail-page URLs used across the admin (search results, cross links). */
export const adminRoutes = {
  dashboard: "/admin",
  order: (number: string) => `/admin/orders/${encodeURIComponent(number)}`,
  product: (id: number) => `/admin/products/${id}`,
  customer: (id: number) => `/admin/customers/${id}`,
} as const;

export type AdminNavEntry =
  | { kind: "link"; section: AdminSection }
  | { kind: "group"; key: AdminNavGroupKey; sections: AdminSection[] };

export function canAccessSection(role: StaffRole, key: AdminSectionKey): boolean {
  return ADMIN_SECTIONS.some((section) => section.key === key && section.roles.includes(role));
}

/**
 * Sidebar entries for a role, in order. Sections of a group are nested in one
 * group entry; a group left with a single visible section (sellers: Catalog →
 * Products) is shown as a plain link instead.
 */
export function adminNavFor(role: StaffRole): AdminNavEntry[] {
  const visible = ADMIN_SECTIONS.filter((section) => section.roles.includes(role));
  const entries: AdminNavEntry[] = [];
  for (const section of visible) {
    if (!section.group) {
      entries.push({ kind: "link", section });
      continue;
    }
    const existing = entries.find((entry) => entry.kind === "group" && entry.key === section.group);
    if (existing?.kind === "group") existing.sections.push(section);
    else entries.push({ kind: "group", key: section.group, sections: [section] });
  }
  return entries.map((entry) => (entry.kind === "group" && entry.sections.length === 1 ? { kind: "link", section: entry.sections[0] } : entry));
}

/** Whether `pathname` (locale-less, e.g. "/admin/products/12") is inside the section. */
export function isSectionActive(pathname: string, section: AdminSection): boolean {
  if (section.href === "/admin") return pathname === "/admin" || pathname === "/admin/";
  return pathname === section.href || pathname.startsWith(`${section.href}/`);
}
