import { notFound } from "next/navigation";
import { cache } from "react";
import type { LocaleCode } from "@/config/site";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getProductBySlug, getProductSlugs, type ProductDetails } from "@/lib/i18n-db";

/** `/p/{id}`: banner links and the admin's "View on store" use the numeric product id. */
export const PRODUCT_ID = /^\d{1,10}$/;

/**
 * The product a `/p/{slug}` URL shows, or the redirect / 404 it gets instead.
 *
 * URLs: `/p/{slug}` with the slug of the current locale. A product without a row
 * in the locale renders its English text at its English slug; a known slug that
 * is not the locale's own (the English one, or another letter case) redirects to
 * it, and `/p/{id}` redirects (307) to the product's slug — to the English page
 * when another product owns that English slug in this locale. Inactive products 404.
 *
 * The segment layout calls it first: it renders outside the route's loading.tsx
 * boundary, so the 307 / 404 keep their status codes (a redirect or notFound()
 * thrown inside the boundary would arrive after a streamed 200). The page calls it
 * again and gets the memoised result.
 */
export const productForRoute = cache(async (locale: LocaleCode, slug: string): Promise<ProductDetails> => {
  const product = await getProductBySlug(locale, slug);
  if (!product) {
    if (PRODUCT_ID.test(slug)) {
      const slugs = await getProductSlugs(Number(slug), { activeOnly: true });
      const own = slugs[locale];
      if (own) redirect({ href: `/p/${own}`, locale });
      // Left out: another product owns the English slug in this locale, so only the English page shows this one.
      const english = slugs[routing.defaultLocale];
      if (english) redirect({ href: `/p/${english}`, locale: routing.defaultLocale });
    }
    notFound();
  }
  if (product.slug !== slug) redirect({ href: `/p/${product.slug}`, locale });
  return product;
});
