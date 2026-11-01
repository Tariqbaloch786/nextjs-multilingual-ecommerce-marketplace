"use server";

import { z } from "zod";
import { isLocaleCode, type LocaleCode } from "@/config/site";
import { getCartLines, getProductsByIds, type CartLineDto, type ProductCard } from "@/lib/i18n-db";

const localeSchema = z.custom<LocaleCode>((value) => typeof value === "string" && isLocaleCode(value));

const loadCartLinesSchema = z.object({
  locale: localeSchema,
  items: z
    .array(z.object({ productId: z.number().int().positive(), variantId: z.number().int().positive().nullable() }))
    .max(100),
});

/** Current prices, stock and labels for cart entries (never trusts client-side prices). */
export async function loadCartLines(input: unknown): Promise<CartLineDto[]> {
  const { locale, items } = loadCartLinesSchema.parse(input);
  return getCartLines(locale, items);
}

const loadProductsByIdsSchema = z.object({
  locale: localeSchema,
  ids: z.array(z.number().int().positive()).max(100),
});

/** Product cards for favorites / recently viewed, in the given order. */
export async function loadProductsByIds(input: unknown): Promise<ProductCard[]> {
  const { locale, ids } = loadProductsByIdsSchema.parse(input);
  return getProductsByIds(locale, ids);
}
