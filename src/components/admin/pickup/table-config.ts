/**
 * URL contract of the pickup points table (client-safe; shared by the server page and
 * the client table):
 *
 *   /admin/pickup-points?status=inactive&q=station&sort=name.asc&edit=12   (or &new=1)
 *
 * - status  absent → ACTIVE points only (the default: inactive points are hidden
 *           everywhere, like at checkout); "inactive" → only deactivated points (so
 *           one can be reactivated); "all" → both. Chosen with the status tabs above
 *           the table (PickupStatusTabs), not with a DataTable select (whose empty
 *           "All" option would contradict the default).
 * - edit    id of the pickup point whose editor drawer opens on load; new=1 opens an empty one
 */
import { defineTableConfig } from "@/lib/admin/table-params";

export const PICKUP_STATUS_VALUES = ["active", "inactive", "all"] as const;
export type PickupStatusView = (typeof PICKUP_STATUS_VALUES)[number];

/** The view without a `status` parameter. */
export const DEFAULT_PICKUP_STATUS: PickupStatusView = "active";

export const PICKUP_POINTS_TABLE = defineTableConfig({
  sortable: ["name", "orders", "id"],
  defaultSort: { id: "name", desc: false },
  filters: {
    status: { type: "enum", values: PICKUP_STATUS_VALUES },
  },
});
