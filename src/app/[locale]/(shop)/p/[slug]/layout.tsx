import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { getProductBySlug, getProductSlugs } from "@/lib/i18n-db";
import { segmentNotFoundMetadata } from "../../segment-not-found";
import { PRODUCT_ID, productForRoute } from "./product-route";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string; slug: string }>;
};

/**
 * Unknown or inactive products: the localized 404 head (see segment-not-found.ts); numeric
 * ids that redirect get none. Memoised lookups, shared with the page.
 */
export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale) || (await getProductBySlug(locale, slug))) return {};
  if (PRODUCT_ID.test(slug) && Object.keys(await getProductSlugs(Number(slug), { activeOnly: true })).length > 0) return {};
  return segmentNotFoundMetadata(locale);
}

/**
 * Resolves the product before the route's loading.tsx boundary: unknown or inactive
 * products answer 404, numeric ids and foreign-locale slugs 307 (see productForRoute).
 * The page below reuses the memoised lookup.
 */
export default async function ProductRouteLayout({ children, params }: Props) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  await productForRoute(locale, slug);
  return children;
}
