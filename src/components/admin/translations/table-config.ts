/**
 * URL contract of the Translations page (client-safe; shared by the server page and the
 * client table):
 *
 *   /admin/translations?type=product&locale=de&status=missing&q=dress&page=2&size=50&sort=id.asc
 *
 * - type    one translatable entity type (sellers: product | productImage only)
 * - locale  limit the status check to one language and show its values inline
 * - status  missing | needsReview | translated | all; absent = "needs work" (missing or needs review)
 * - sort    id.desc (newest first, default) or id.asc
 */
import { LOCALE_CODES } from "@/config/site";
import { TRANSLATABLE_TYPES } from "@/lib/admin/translatable";
import { defineTableConfig } from "@/lib/admin/table-params";

/** Values of the `status` URL parameter; absent means "issues" (missing or needs review). */
export const STATUS_PARAM_VALUES = ["missing", "needsReview", "translated", "all"] as const;
export type StatusParam = (typeof STATUS_PARAM_VALUES)[number];

/** Tabs above the table, in order ("issues" = no parameter). */
export const STATUS_TABS = ["issues", ...STATUS_PARAM_VALUES] as const;
export type StatusTab = (typeof STATUS_TABS)[number];

export const TRANSLATIONS_TABLE = defineTableConfig({
  sortable: ["id"],
  defaultSort: { id: "id", desc: true },
  filters: {
    type: { type: "enum", values: TRANSLATABLE_TYPES },
    locale: { type: "enum", values: LOCALE_CODES },
    status: { type: "enum", values: STATUS_PARAM_VALUES },
  },
});

/** Bulk translation is sent in chunks of this size (the action accepts at most 50 keys). */
export const BULK_TRANSLATE_CHUNK = 50;
