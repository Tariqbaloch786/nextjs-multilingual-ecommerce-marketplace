/**
 * URL contracts of the brand and attribute tables (client-safe; shared by the server
 * pages and the client tables — must not be a "use client" module):
 *
 *   /admin/brands?q=nord&translation=incomplete&sort=products.desc&page=2&size=50&edit=12
 *   /admin/attributes?type=color,size&filterable=true&sort=key.asc&edit=3
 *
 * `edit={id}` / `new=1` open the editor drawer (handled on the client, not part of the
 * table state). `translation`: incomplete (a language is missing) | needsReview | complete.
 */
import { ATTRIBUTE_TYPES } from "@/components/admin/catalog/schemas";
import { defineTableConfig } from "@/lib/admin/table-params";

export const TRANSLATION_FILTER_VALUES = ["incomplete", "needsReview", "complete"] as const;
export type TranslationFilterValue = (typeof TRANSLATION_FILTER_VALUES)[number];

export const BRANDS_TABLE = defineTableConfig({
  sortable: ["name", "slug", "products", "createdAt"],
  defaultSort: { id: "name", desc: false },
  filters: {
    translation: { type: "enum", values: TRANSLATION_FILTER_VALUES },
    hasProducts: { type: "boolean" },
  },
});

export const ATTRIBUTES_TABLE = defineTableConfig({
  sortable: ["sortOrder", "key", "name", "values", "usage"],
  defaultSort: { id: "sortOrder", desc: false },
  filters: {
    type: { type: "enum", values: ATTRIBUTE_TYPES, multiple: true },
    filterable: { type: "boolean" },
    translation: { type: "enum", values: TRANSLATION_FILTER_VALUES },
  },
});
