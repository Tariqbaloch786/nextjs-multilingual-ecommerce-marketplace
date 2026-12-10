import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AddressBook } from "@/components/account/AddressBook";
import { routing } from "@/i18n/routing";
import { listUserAddresses, MAX_ADDRESSES_PER_USER } from "@/lib/addresses";
import { requirePageUser } from "@/lib/auth/session";
import { pageMetadata } from "@/lib/seo/page-metadata";

type Props = { params: Promise<{ locale: string }> };

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "account.addresses" });
  return pageMetadata({ locale, path: "/account/addresses", title: t("title"), robots: "private" });
}

/** /account/addresses: the address book offered at checkout for courier delivery. */
export default async function AccountAddressesPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const user = await requirePageUser(locale, "/account/addresses");
  const [addresses, t] = await Promise.all([listUserAddresses(user.id), getTranslations("account.addresses")]);

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold tracking-tight wrap-break-word md:text-3xl">{t("title")}</h1>
      <AddressBook
        initialAddresses={addresses}
        max={MAX_ADDRESSES_PER_USER}
        defaults={{ fullName: user.name ?? "", phone: user.phone ?? "" }}
      />
    </div>
  );
}
