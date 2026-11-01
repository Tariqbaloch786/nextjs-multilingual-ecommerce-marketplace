import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountAvatar } from "@/components/account/AccountAvatar";
import { AccountNav } from "@/components/account/AccountNav";
import { initialsOf } from "@/components/account/account-format";
import { routing } from "@/i18n/routing";
import { getSessionUser } from "@/lib/auth/session";

type Props = {
  children: ReactNode;
  params: Promise<{ locale: string }>;
};

/**
 * Account shell: greeting card with an initials avatar and the section menu
 * (left column from `md`, a scrollable pill row on phones), content on the
 * right. The middleware already sends signed-out visitors to /login; every
 * page also calls requirePageUser with its own path (so `next` is exact),
 * which is why the layout renders the bare page when there is no session.
 */
export default async function AccountLayout({ children, params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const user = await getSessionUser();
  if (!user) return children;

  const t = await getTranslations("account");
  const contact = user.email ?? user.phone;

  return (
    <div className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <div className="grid gap-4 md:grid-cols-[15rem_minmax(0,1fr)] md:gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside aria-label={t("title")} className="min-w-0 space-y-3 md:sticky md:top-24 md:self-start">
          <div className="flex items-center gap-3 rounded-md border border-border bg-surface p-3 md:p-4">
            <AccountAvatar initials={initialsOf(user.name, locale)} />
            <div className="min-w-0">
              <p className="text-base leading-snug font-semibold wrap-break-word">
                {user.name ? t("greeting", { name: user.name }) : t("greetingAnonymous")}
              </p>
              {contact && (
                <p dir={user.email ? undefined : "ltr"} className="truncate text-sm text-muted-foreground">
                  {contact}
                </p>
              )}
            </div>
          </div>
          <AccountNav />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
