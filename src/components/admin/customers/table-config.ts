/**
 * URL contract of the admin customers list (client-safe; shared by the server
 * page and the client table):
 *
 *   /admin/customers?role=SELLER,ADMIN&blocked=true&joined=2026-01-01..&q=alex&sort=spent.desc
 *
 * - role     account roles (several)
 * - blocked  true | false
 * - joined   registration date range (UTC days)
 * - q        name, email or phone (phones compared without spaces / dashes / brackets)
 * - sort     createdAt (newest first, default) | orders (number of orders) | spent (non-cancelled order totals)
 */
import { defineTableConfig } from "@/lib/admin/table-params";

export const USER_ROLES = ["CUSTOMER", "SELLER", "ADMIN"] as const;
export type UserRoleCode = (typeof USER_ROLES)[number];

export const CUSTOMERS_TABLE = defineTableConfig({
  sortable: ["createdAt", "orders", "spent"],
  defaultSort: { id: "createdAt", desc: true },
  filters: {
    role: { type: "enum", values: USER_ROLES, multiple: true },
    blocked: { type: "boolean" },
    joined: { type: "dateRange" },
  },
});

export type CustomersTableConfig = typeof CUSTOMERS_TABLE;
