/**
 * URL contract of the admin orders list (client-safe; shared by the server page
 * and the client table):
 *
 *   /admin/orders?status=NEW,PAID&paymentStatus=PENDING&paymentMethod=CARD&delivery=PICKUP
 *                &created=2026-01-01..2026-01-31&q=2026-12&sort=total.desc&page=2&size=50
 *
 * - status         order statuses (several)
 * - paymentStatus  payment statuses (several)
 * - paymentMethod  CARD | CASH_ON_DELIVERY
 * - delivery       PICKUP | COURIER
 * - created        placement date range (UTC days)
 * - customer       one account id (admins only; links from the customer page, shown as a removable chip)
 * - q             order number ("2026-12" and "#2026-000012" both work), email, phone or recipient name
 *                  (sellers: number and recipient name only)
 * - sort           createdAt (newest first, default) | total
 */
import { DELIVERY_METHODS, ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } from "@/lib/order-types";
import { defineTableConfig } from "@/lib/admin/table-params";

export const ORDERS_TABLE = defineTableConfig({
  sortable: ["createdAt", "total"],
  defaultSort: { id: "createdAt", desc: true },
  filters: {
    status: { type: "enum", values: ORDER_STATUSES, multiple: true },
    paymentStatus: { type: "enum", values: PAYMENT_STATUSES, multiple: true },
    paymentMethod: { type: "enum", values: PAYMENT_METHODS },
    delivery: { type: "enum", values: DELIVERY_METHODS },
    created: { type: "dateRange" },
    customer: { type: "int" },
  },
});

export type OrdersTableConfig = typeof ORDERS_TABLE;
