/**
 * URL contract of the promo codes table (client-safe; shared by the server page and
 * the client table):
 *
 *   /admin/promo-codes?type=PERCENT,FIXED&status=active&q=WEL&sort=createdAt.desc&edit=12   (or &new=1)
 *
 * - type    one or more PromoType values
 * - status  computed status (see promoStatusOf): active | scheduled | expired | exhausted | inactive
 */
import { PROMO_STATUSES, PROMO_TYPES } from "@/components/admin/promos/promo-schema";
import { defineTableConfig } from "@/lib/admin/table-params";

export const PROMOS_TABLE = defineTableConfig({
  sortable: ["code", "createdAt", "usedCount", "endsAt"],
  defaultSort: { id: "createdAt", desc: true },
  filters: {
    type: { type: "enum", values: PROMO_TYPES, multiple: true },
    status: { type: "enum", values: PROMO_STATUSES },
  },
});
