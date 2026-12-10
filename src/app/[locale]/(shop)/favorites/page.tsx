import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { FavoritesView } from "@/components/favorites/FavoritesView";
import { routing } from "@/i18n/routing";
import { pageMetadata } from "@/lib/seo/page-metadata";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "favorites" });
  return pageMetadata({ locale, path: "/favorites", title: t("title"), robots: "private" });
}

export default async function FavoritesPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("favorites");

  return (
    <div className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <h1 className="mb-4 text-2xl font-bold tracking-tight md:text-3xl">{t("title")}</h1>
      <FavoritesView />
    </div>
  );
}
