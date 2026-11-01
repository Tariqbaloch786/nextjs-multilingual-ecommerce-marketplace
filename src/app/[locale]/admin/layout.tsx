import type { Metadata } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { NextIntlClientProvider, hasLocale } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { AdminFrame } from "@/components/admin/shell/AdminFrame";
import { AdminToaster } from "@/components/admin/shell/AdminToaster";
import type { AdminShellUser } from "@/components/admin/shell/AdminUserMenu";
import { StoreNamesProvider } from "@/components/admin/settings/StoreNamesProvider";
import { StoreNameProvider } from "@/components/settings/StoreNameProvider";
import { adminClientMessages } from "@/i18n/client-messages";
import { routing } from "@/i18n/routing";
import { isUnlinkedSeller, requireStaffPage } from "@/lib/admin/access";
import { getStoreName, getStoreNames } from "@/lib/store-name";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string }>;
};

/** Per-user data on every admin page: never prerendered or cached. */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Omit<Props, "children">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const [t, storeName] = await Promise.all([getTranslations({ locale, namespace: "admin.shell" }), getStoreName(locale)]);
  const title = t("title");
  return {
    // The root template ("%s | store") wraps the default; admin pages use this template instead.
    title: { default: title, template: `%s · ${title} | ${storeName}` },
    robots: { index: false, follow: false, nocache: true },
  };
}

/**
 * Admin shell for /{locale}/admin/**: no storefront chrome (that lives in
 * (shop)/layout.tsx). Staff only — signed-out visitors are sent to the login
 * page and customers get the 404 (the middleware already redirects both;
 * this is the server-side check with the role from the database). Every page
 * must still call requireStaffPage / requireAdminPage itself.
 *
 * The nested NextIntlClientProvider adds the `admin` namespace to the client
 * messages (the root layout ships everything except `admin` and `email`).
 */
export default async function AdminLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const staff = await requireStaffPage(locale, "/admin");
  const [messages, t, storeNames] = await Promise.all([getMessages(), getTranslations("admin.shell"), getStoreNames()]);
  const user: AdminShellUser = {
    id: staff.id,
    name: staff.name,
    email: staff.email,
    phone: staff.phone,
    role: staff.role,
    sellerId: staff.sellerId,
  };

  return (
    <NextIntlClientProvider messages={adminClientMessages(messages)}>
      {/* Store names (admin Settings): the admin locale's for useStoreName(), every locale's for editor previews. */}
      <StoreNameProvider storeName={storeNames[locale]}>
        <StoreNamesProvider names={storeNames}>
          <AdminFrame user={user}>
            {isUnlinkedSeller(staff) && (
              <p role="status" className="mb-4 rounded-md border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900 wrap-break-word">
                {t("unlinkedSeller")}
              </p>
            )}
            {children}
          </AdminFrame>
        </StoreNamesProvider>
      </StoreNameProvider>
      <AdminToaster />
    </NextIntlClientProvider>
  );
}
