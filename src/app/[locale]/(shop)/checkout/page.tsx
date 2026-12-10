import type { Metadata } from "next";
import { ChevronLeft } from "lucide-react";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CheckoutEmpty } from "@/components/checkout/CheckoutEmpty";
import { CheckoutView } from "@/components/checkout/CheckoutView";
import { confirmationEmailFor, unpaidCardOrderNumbers } from "@/components/checkout/order-state";
import { PendingOrderNotice } from "@/components/checkout/PendingOrderNotice";
import { CheckoutNotice } from "@/components/checkout/ui";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getProfile } from "@/lib/account";
import { listUserAddresses } from "@/lib/addresses";
import { requirePageUser } from "@/lib/auth/session";
import { getPickupPoints } from "@/lib/i18n-db";
import { getCheckoutSummary, getUserOrders } from "@/lib/orders";
import { getClientPaymentConfig } from "@/lib/payments";
import { pageMetadata } from "@/lib/seo/page-metadata";

type Props = { params: Promise<{ locale: string }> };

/** Per-user page (session, DB cart): never cached. */
export const dynamic = "force-dynamic";

/** Recent orders scanned for unpaid card orders (a declined or abandoned Stripe payment). */
const RECENT_ORDERS = 10;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "checkout" });
  return pageMetadata({ locale, path: "/checkout", title: t("title"), robots: "private" });
}

/**
 * Checkout for the signed-in shopper's SELECTED cart lines (the middleware
 * already redirects guests to /login?next=…; requirePageUser is the second
 * line of defence). Data: summary with current prices and issues, pickup
 * points, saved addresses, the browser-side payment config, the account's
 * verified email (the only place confirmations go) and recent unpaid card
 * orders (after a declined payment the cart is already empty, so the shopper
 * is pointed to the order page to pay or cancel).
 */
export default async function CheckoutPage({ params }: Props) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const user = await requirePageUser(locale, `/${locale}/checkout`);
  const [t, summary, pickupPoints, addresses, profile, recentOrders] = await Promise.all([
    getTranslations("checkout"),
    getCheckoutSummary(user.id, locale),
    getPickupPoints(locale),
    listUserAddresses(user.id),
    getProfile(user.id),
    getUserOrders(user.id, { take: RECENT_ORDERS }),
  ]);
  const payment = getClientPaymentConfig();
  const stockIssues = summary.issues.filter((issue) => issue.kind === "stock");
  const unpaidOrders = unpaidCardOrderNumbers(recentOrders);

  return (
    <div className="mx-auto max-w-7xl px-4 py-4 md:py-6">
      <Link
        href="/cart"
        className="mb-2 inline-flex min-h-10 items-center gap-1 rounded-sm text-sm text-muted-foreground hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        <ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t("backToCart")}
      </Link>
      <h1 className="mb-4 text-2xl font-bold tracking-tight wrap-break-word md:text-3xl">{t("title")}</h1>
      {summary.lines.length === 0 ? (
        <CheckoutEmpty>
          {(unpaidOrders.length > 0 || stockIssues.length > 0) && (
            <div className="space-y-3">
              {unpaidOrders.map((number) => (
                <PendingOrderNotice key={number} number={number} />
              ))}
              {stockIssues.length > 0 && (
                <CheckoutNotice
                  tone="warning"
                  title={t("issues.stockTitle")}
                  items={stockIssues.map((issue) => t("issues.unavailable", { name: issue.name || t("issues.unknownItem") }))}
                />
              )}
            </div>
          )}
        </CheckoutEmpty>
      ) : (
        <CheckoutView
          initialSummary={summary}
          pickupPoints={pickupPoints}
          addresses={addresses}
          user={{ name: user.name, email: user.email, phone: user.phone }}
          confirmationEmail={confirmationEmailFor(profile)}
          unpaidOrders={unpaidOrders}
          payment={payment}
        />
      )}
    </div>
  );
}
