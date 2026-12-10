import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { getSellerById } from "@/lib/i18n-db";
import { segmentNotFoundMetadata } from "../../segment-not-found";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string; id: string }>;
};

/** Seller ids are INT columns: longer or larger numbers are not ids. */
const SELLER_ID = /^\d{1,10}$/;
const MAX_ID = 2_147_483_647;

/** An unknown id: the localized 404 head (see segment-not-found.ts). Memoised lookup, shared with the page. */
export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { locale, id } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const found = SELLER_ID.test(id) && Number(id) <= MAX_ID && (await getSellerById(locale, Number(id))) !== null;
  return found ? {} : segmentNotFoundMetadata(locale);
}

/**
 * Looks the seller up before the route's loading.tsx boundary, so an unknown id answers
 * 404 (a notFound() inside the boundary would arrive after a streamed 200). The page
 * reuses the memoised lookup.
 */
export default async function SellerRouteLayout({ children, params }: Props) {
  const { locale, id } = await params;
  if (!hasLocale(routing.locales, locale) || !SELLER_ID.test(id) || Number(id) > MAX_ID) notFound();
  setRequestLocale(locale);
  if (!(await getSellerById(locale, Number(id)))) notFound();
  return children;
}
