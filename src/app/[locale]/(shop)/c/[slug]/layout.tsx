import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { getCategoryBySlug } from "@/lib/i18n-db";
import { segmentNotFoundMetadata } from "../../segment-not-found";
import { categoryForRoute, isClientNavigation, redirectToCanonicalCategory } from "./category-route";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string; slug: string }>;
};

/** An unknown slug: the localized 404 head (see segment-not-found.ts). Memoised lookup, shared with the page. */
export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale) || /^\d+$/.test(slug)) return {};
  return (await getCategoryBySlug(locale, slug)) ? {} : segmentNotFoundMetadata(locale);
}

/**
 * Resolves the category before the route's loading.tsx boundary, so unknown slugs
 * answer 404 and numeric ids / foreign-locale slugs 307 (see category-route.ts).
 */
export default async function CategoryRouteLayout({ children, params }: Props) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const category = await categoryForRoute(locale, slug);
  if (category.slug !== slug && !(await isClientNavigation())) redirectToCanonicalCategory(locale, category);
  return children;
}
