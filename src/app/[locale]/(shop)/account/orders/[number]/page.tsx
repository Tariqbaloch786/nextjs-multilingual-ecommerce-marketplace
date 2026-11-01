import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { OrderPaymentActions, type ResumePaymentConfig } from "@/components/account/OrderPaymentActions";
import { RepeatOrderButton } from "@/components/account/RepeatOrderButton";
import { PaymentReturnHandler } from "@/components/checkout/PaymentReturnHandler";
import { paymentDisplayStatus } from "@/components/orders/order-display";
import { OrderDeliveryInfo } from "@/components/orders/OrderDeliveryInfo";
import { OrderItemsList } from "@/components/orders/OrderItemsList";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/orders/OrderStatusBadge";
import { OrderTimeline } from "@/components/orders/OrderTimeline";
import { OrderTotals } from "@/components/orders/OrderTotals";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { requirePageUser } from "@/lib/auth/session";
import { orderPaymentActions } from "@/lib/order-types";
import { getUserOrder } from "@/lib/orders";
import { getClientPaymentConfig, stripeMinorUnits } from "@/lib/payments";

type Props = {
  params: Promise<{ locale: string; number: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export const dynamic = "force-dynamic";

/** Order numbers look like "2026-000001" (src/lib/orders.ts). */
const ORDER_NUMBER = /^\d{4}-\d{6,}$/;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, number } = await params;
  if (!hasLocale(routing.locales, locale) || !ORDER_NUMBER.test(number)) return {};
  const t = await getTranslations({ locale, namespace: "orders" });
  return { title: t("number", { number }), robots: { index: false, follow: false } };
}

function Card({
  title,
  titleId,
  children,
  className = "",
  focusableTitle = false,
}: {
  title: string;
  titleId: string;
  children: ReactNode;
  className?: string;
  /** The heading can take focus programmatically (after an action inside the card removed its buttons). */
  focusableTitle?: boolean;
}) {
  return (
    <section aria-labelledby={titleId} className={`rounded-md border border-border bg-surface p-4 md:p-5 ${className}`}>
      <h2
        id={titleId}
        tabIndex={focusableTitle ? -1 : undefined}
        className="mb-3 rounded-xs text-base font-semibold wrap-break-word focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * /account/orders/{number}: status timeline, items, delivery, recipient,
 * payment, totals and "Repeat order". An order that is not paid yet also gets
 * "Cancel order" and, for an unpaid Stripe card order while Stripe is
 * configured, "Complete payment" (orderPaymentActions). Coming back from a
 * redirect-based Stripe payment (`redirect_status` in the URL) confirms it.
 * Another user's (or an unknown) number is a 404.
 */
export default async function AccountOrderPage({ params, searchParams }: Props) {
  const { locale, number } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  if (!ORDER_NUMBER.test(number)) notFound();
  const user = await requirePageUser(locale, `/account/orders/${number}`);
  const order = await getUserOrder(user.id, number, locale);
  if (!order) notFound();

  const [t, tMethod, format, query] = await Promise.all([
    getTranslations("orders"),
    getTranslations("paymentMethod"),
    getFormatter(),
    searchParams,
  ]);
  const placed = format.dateTime(new Date(order.createdAt), { dateStyle: "long", timeStyle: "short" });
  const snapshotLang = order.locale === locale ? undefined : order.locale;
  const { payment } = order;

  const actions = orderPaymentActions({
    status: order.status,
    paymentMethod: payment.method,
    paymentStatus: payment.status,
    provider: payment.provider,
  });
  // "Complete payment" needs the browser-side Stripe key; without Stripe keys the button is not offered.
  let resume: ResumePaymentConfig | null = null;
  if (actions.canResumePayment) {
    const config = getClientPaymentConfig();
    if (config.provider === "stripe") {
      resume = {
        publishableKey: config.publishableKey,
        // The snapshot total in the order's currency: what the PaymentIntent was created for.
        amountMinor: stripeMinorUnits(order.totals.total, order.currency),
        total: order.totals.total,
        currency: order.displayCurrency,
      };
    }
  }
  // Back from a redirect-based Stripe payment started on this page while the order is still unpaid.
  const stripeReturn =
    typeof query.redirect_status === "string" &&
    payment.method === "CARD" &&
    payment.provider === "stripe" &&
    payment.status === "PENDING" &&
    order.status === "NEW";
  const showActions = !stripeReturn && (actions.canCancel || resume !== null);

  return (
    <div>
      <Link
        href="/account/orders"
        className="mb-3 inline-flex min-h-10 items-center gap-1 rounded-sm text-sm font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        <ChevronLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
        {t("backToOrders")}
      </Link>

      <header className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight wrap-break-word md:text-3xl">{t("number", { number: order.number })}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            <time dateTime={order.createdAt}>{t("placedOn", { date: placed })}</time>
          </p>
        </div>
        <OrderStatusBadge status={order.status} className="text-sm" />
      </header>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          <Card title={t("timeline.title")} titleId="order-timeline">
            <OrderTimeline steps={order.timeline} paymentMethod={order.payment.method} labelledBy="order-timeline" />
          </Card>
          <Card title={t("itemsTitle")} titleId="order-items">
            <OrderItemsList items={order.items} currency={order.displayCurrency} snapshotLocale={order.locale} />
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          <Card title={t("summary.title")} titleId="order-summary">
            <OrderTotals totals={order.totals} currency={order.displayCurrency} promoCode={order.promoCode} />
            <div className="mt-4">
              <RepeatOrderButton number={order.number} />
            </div>
          </Card>

          <Card title={t("delivery.title")} titleId="order-delivery">
            <OrderDeliveryInfo delivery={order.delivery} snapshotLocale={order.locale} />
          </Card>

          <Card title={t("recipient.title")} titleId="order-recipient">
            <div className="space-y-0.5 text-sm wrap-break-word">
              <p lang={snapshotLang} className="font-medium">
                {order.recipient.name}
              </p>
              <p dir="ltr" className="text-muted-foreground">
                {order.recipient.phone}
              </p>
              {order.recipient.email && <p className="break-all text-muted-foreground">{order.recipient.email}</p>}
            </div>
          </Card>

          <Card title={t("payment.title")} titleId="order-payment" focusableTitle>
            <dl className="space-y-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <dt className="text-muted-foreground">{t("payment.method")}</dt>
                <dd className="min-w-0 text-end wrap-break-word">{tMethod(payment.method)}</dd>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <dt className="text-muted-foreground">{t("payment.status")}</dt>
                <dd className="min-w-0">
                  <PaymentStatusBadge status={paymentDisplayStatus({ status: order.status, paymentStatus: payment.status })} />
                </dd>
              </div>
            </dl>
            {payment.paidAt && (
              <p className="mt-2 text-xs text-muted-foreground">
                <time dateTime={payment.paidAt}>
                  {t("payment.paidOn", { date: format.dateTime(new Date(payment.paidAt), { dateStyle: "medium", timeStyle: "short" }) })}
                </time>
              </p>
            )}
            {payment.method === "CASH_ON_DELIVERY" && payment.status === "PENDING" && order.status !== "CANCELLED" && (
              <p className="mt-2 text-xs text-muted-foreground">{t("payment.cashNote")}</p>
            )}
            {stripeReturn && <PaymentReturnHandler number={order.number} />}
            {showActions && (
              <OrderPaymentActions number={order.number} canCancel={actions.canCancel} resume={resume} focusAfterId="order-payment" />
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
