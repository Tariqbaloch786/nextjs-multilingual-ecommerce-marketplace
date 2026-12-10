import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { requireAdminPage } from "@/lib/admin/access";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string }>;
};

/**
 * Admin-only section: a seller gets the 404 here, before the loading.tsx boundary (a
 * notFound() inside it would arrive after a streamed 200). The pages keep their own
 * requireAdminPage guard (layout and page render in parallel).
 */
export default async function AdminPickupPointsLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  await requireAdminPage(locale, "/admin/pickup-points");
  return children;
}
