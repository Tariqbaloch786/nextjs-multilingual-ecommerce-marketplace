/** Sort options shared by the query layer (server) and the catalog UI (client). Safe to import anywhere. */
export const PRODUCT_SORTS = ["relevance", "popular", "newest", "price_asc", "price_desc", "rating", "discount"] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];
