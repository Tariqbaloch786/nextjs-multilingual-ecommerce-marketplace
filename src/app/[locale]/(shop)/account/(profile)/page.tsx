import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ProfileView } from "@/components/account/ProfileView";
import { routing } from "@/i18n/routing";
import { getProfile, phoneSignInAvailable } from "@/lib/account";
import { requirePageUser } from "@/lib/auth/session";
import { pageMetadata } from "@/lib/seo/page-metadata";

type Props = { params: Promise<{ locale: string }> };

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "account.profile" });
  return pageMetadata({ locale, path: "/account", title: t("title"), robots: "private" });
}

/** /account: name, email language, and the verified email / phone change flows. */
export default async function AccountProfilePage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const user = await requirePageUser(locale, "/account");
  const profile = await getProfile(user.id);
  if (!profile) notFound();
  const t = await getTranslations("account.profile");

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold tracking-tight wrap-break-word md:text-3xl">{t("title")}</h1>
      <ProfileView initialProfile={profile} phoneSignIn={phoneSignInAvailable()} />
    </div>
  );
}
