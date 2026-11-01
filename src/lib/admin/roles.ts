/**
 * Staff roles (edge-, client- and server-safe: no imports).
 *
 * Used by the middleware (JWT role gate for /{locale}/admin), the admin
 * shell (role-aware navigation) and src/lib/admin/access.ts (DB-backed
 * guards). The database enum is `UserRole` (CUSTOMER | SELLER | ADMIN).
 */

/** Roles that may open /{locale}/admin. ADMIN sees everything, SELLER only their own data. */
export const STAFF_ROLES = ["ADMIN", "SELLER"] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

/** True for "ADMIN" and "SELLER"; false for "CUSTOMER", undefined and anything else. */
export function isStaffRole(role: unknown): role is StaffRole {
  return role === "ADMIN" || role === "SELLER";
}
