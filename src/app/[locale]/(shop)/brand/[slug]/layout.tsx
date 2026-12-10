import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { getBrandBySlug } from "@/lib/i18n-db";
import { segmentNotFoundMetadata } from "../../segment-not-found";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string; slug: string }>;
};

/** An unknown slug: the localized 404 head (see segment-not-found.ts). Memoised lookup, shared with the page. */
export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  return (await getBrandBySlug(locale, slug)) ? {} : segmentNotFoundMetadata(locale);
}

/**
 * Looks the brand up before the route's loading.tsx boundary, so an unknown slug answers
 * 404 (a notFound() inside the boundary would arrive after a streamed 200). The page
 * reuses the memoised lookup.
 */
export default async function BrandRouteLayout({ children, params }: Props) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  if (!(await getBrandBySlug(locale, slug))) notFound();
  return children;
}
