/**
 * URL contract of /admin/products (client-safe; shared by the server page, the client
 * table and P2's CSV export route, which accepts the same filter names):
 *
 *   /admin/products?q=dress&category=12&brand=3,4&seller=2&status=active&lowStock=true&sort=price.asc&page=2&size=50
 *
 * - q         name (admin locale or English), SKU (product or variant) or "#id"
 * - category  any category id; matches its whole subtree
 * - brand     brand ids (repeated or comma-separated)
 * - seller    seller ids (admins only; ignored for sellers)
 * - status    active | inactive
 * - lowStock  true = some variant below the store's low-stock threshold, false = none
 * - sort      name | price | stock | sold | rating | newest (default newest.desc)
 */
import { defineTableConfig } from "@/lib/admin/table-params";

export const PRODUCT_STATUS_VALUES = ["active", "inactive"] as const;

export const PRODUCTS_TABLE = defineTableConfig({
  sortable: ["name", "price", "stock", "sold", "rating", "newest"],
  defaultSort: { id: "newest", desc: true },
  filters: {
    category: { type: "int" },
    brand: { type: "int", multiple: true },
    seller: { type: "int", multiple: true },
    status: { type: "enum", values: PRODUCT_STATUS_VALUES },
    lowStock: { type: "boolean" },
  },
});

/** Query parameters the "Export CSV" link forwards to /api/admin/products/export. */
export const EXPORT_PARAM_KEYS = ["q", "category", "brand", "status", "seller"] as const;
