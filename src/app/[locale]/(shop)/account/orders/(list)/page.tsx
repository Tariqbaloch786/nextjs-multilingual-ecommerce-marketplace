import { Package } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountEmptyState } from "@/components/account/AccountEmptyState";
import { OrderCard } from "@/components/orders/OrderCard";
import { routing } from "@/i18n/routing";
import { requirePageUser } from "@/lib/auth/session";
import { getUserOrders } from "@/lib/orders";
import { pageMetadata } from "@/lib/seo/page-metadata";

type Props = { params: Promise<{ locale: string }> };

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "orders" });
  return pageMetadata({ locale, path: "/account/orders", title: t("title"), robots: "private" });
}

/** /account/orders: the user's orders, newest first. */
export default async function AccountOrdersPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const user = await requirePageUser(locale, "/account/orders");
  const [orders, t, tEmpty] = await Promise.all([
    getUserOrders(user.id),
    getTranslations("orders"),
    getTranslations("empty.orders"),
  ]);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h1 className="text-2xl font-bold tracking-tight wrap-break-word md:text-3xl">{t("title")}</h1>
        {orders.length > 0 && <p className="text-sm text-muted-foreground">{t("count", { count: orders.length })}</p>}
      </div>
      {orders.length === 0 ? (
        <AccountEmptyState
          icon={Package}
          title={tEmpty("title")}
          description={tEmpty("description")}
          action={{ href: "/", label: t("emptyCta") }}
        />
      ) : (
        <ul className="space-y-3">
          {orders.map((order) => (
            <li key={order.number}>
              <OrderCard order={order} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
