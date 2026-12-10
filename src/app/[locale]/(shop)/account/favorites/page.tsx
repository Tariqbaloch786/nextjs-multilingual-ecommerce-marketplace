import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { FavoritesView } from "@/components/favorites/FavoritesView";
import { routing } from "@/i18n/routing";
import { requirePageUser } from "@/lib/auth/session";
import { pageMetadata } from "@/lib/seo/page-metadata";

type Props = { params: Promise<{ locale: string }> };

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "favorites" });
  return pageMetadata({ locale, path: "/account/favorites", title: t("title"), robots: "private" });
}

/** /account/favorites: the same favorites grid as /favorites, inside the account shell. */
export default async function AccountFavoritesPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  await requirePageUser(locale, "/account/favorites");
  const t = await getTranslations("favorites");

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold tracking-tight wrap-break-word md:text-3xl">{t("title")}</h1>
      {/* ProductGrid picks columns by viewport; next to the account menu the column is narrower,
          so size its grid (FavoritesView > div > ul) by this container instead. */}
      <div className="@container [&>div>ul]:grid-cols-2 @md:[&>div>ul]:grid-cols-3 @2xl:[&>div>ul]:grid-cols-4 @4xl:[&>div>ul]:grid-cols-5">
        <FavoritesView />
      </div>
    </div>
  );
}
