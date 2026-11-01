"use server";

import { z } from "zod";
import { isLocaleCode, type LocaleCode } from "@/config/site";
import { listProducts, productFiltersSchema, productSortSchema, type ProductList } from "@/lib/i18n-db";

const loadProductsPageSchema = z.object({
  locale: z.custom<LocaleCode>((value) => typeof value === "string" && isLocaleCode(value)),
  page: z.number().int().min(1).max(500),
  pageSize: z.number().int().min(1).max(48).default(20),
  sort: productSortSchema.default("rating"),
  categoryId: z.number().int().positive().optional(),
  brandId: z.number().int().positive().optional(),
  sellerId: z.number().int().positive().optional(),
  query: z.string().trim().max(100).optional(),
  filters: productFiltersSchema.optional(),
});

/**
 * Loads one page of product cards for the homepage feed and the catalog
 * infinite scroll. Input is validated with Zod because it arrives from the client.
 */
export async function loadProductsPage(input: unknown): Promise<ProductList> {
  const { locale, page, pageSize, sort, categoryId, brandId, sellerId, query, filters } = loadProductsPageSchema.parse(input);
  return listProducts(locale, { page, pageSize, sort, categoryId, brandId, sellerId, query: query || undefined, filters });
}
