import type { Metadata } from "next";
import { CircleCheck, Clock, CreditCard, MapPin, Truck, User } from "lucide-react";
import Image from "next/image";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { countryName } from "@/components/address/address-values";
import { confirmationEmailFor, confirmationSentTo, isUnpaidCardOrder, PAYMENT_RETURN_PARAM } from "@/components/checkout/order-state";
import { PaymentReturnHandler } from "@/components/checkout/PaymentReturnHandler";
import { orderPageHref } from "@/components/checkout/PendingOrderNotice";
import { OrderStatusPill, PaymentStatusPill } from "@/components/checkout/StatusPill";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { getProfile } from "@/lib/account";
import { requirePageUser } from "@/lib/auth/session";
import { formatMoney } from "@/lib/money";
import { getUserOrder } from "@/lib/orders";
import { pageMetadata } from "@/lib/seo/page-metadata";

type Props = {
  params: Promise<{ locale: string; number: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** Per-user page: never cached. */
export const dynamic = "force-dynamic";

const ORDER_NUMBER = /^\d{4}-\d{6,}$/;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, number } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "orderSuccess" });
  return pageMetadata({ locale, path: `/order/${encodeURIComponent(number)}/success`, title: t("title"), robots: "private" });
}

function Card({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-md border border-border bg-surface p-4 sm:p-5">
      <h2 className="mb-3 flex items-center gap-2 text-base font-bold">
        <span aria-hidden="true" className="text-brand-700">
          {icon}
        </span>
        <span className="min-w-0 wrap-break-word">{title}</span>
      </h2>
      {children}
    </section>
  );
}

/**
 * "Thank you" page after placing an order: number, status, delivery,
 * recipient, payment, items and totals, with links to track the order and to
 * keep shopping. Only the order's owner can open it (others get the 404).
 * Snapshot texts (item names, pickup point) are in the order's locale and are
 * tagged with `lang` when it differs from the page.
 *
 * A card order that is still unpaid (declined, abandoned or being confirmed)
 * is not presented as done: it says the order waits for payment and points to
 * the order page, where it can be paid for or cancelled. The "email sent"
 * line names the address the server really used — the account's verified
 * email — and only once a confirmation actually went out.
 */
export default async function OrderSuccessPage({ params, searchParams }: Props) {
  const { locale, number } = await params;
  if (!hasLocale(routing.locales, locale) || !ORDER_NUMBER.test(number)) notFound();
  setRequestLocale(locale);

  const user = await requirePageUser(locale, `/${locale}/order/${number}/success`);
  const [order, profile] = await Promise.all([getUserOrder(user.id, number, locale), getProfile(user.id)]);
  if (!order) notFound();

  const [t, tCheckout, tForm, tCommon, tDelivery, tPayment, format, query] = await Promise.all([
    getTranslations("orderSuccess"),
    getTranslations("checkout"),
    getTranslations("addressForm"),
    getTranslations("common"),
    getTranslations("deliveryMethod"),
    getTranslations("paymentMethod"),
    getFormatter(),
    searchParams,
  ]);
  // A placed order is shown in the currency it was charged in (its snapshot; never converted again).
  const money = (value: number) => formatMoney(value, order.displayCurrency, locale);
  const snapshotLang = order.locale !== locale ? order.locale : undefined;
  const { delivery, payment, totals } = order;

  const awaitingPayment = isUnpaidCardOrder({ status: order.status, paymentMethod: payment.method, paymentStatus: payment.status });
  // Back from a redirect-based Stripe payment (or a card the checkout could not record) while still unpaid: confirm it client-side.
  const stripeReturn =
    typeof query[PAYMENT_RETURN_PARAM] === "string" && awaitingPayment && payment.provider === "stripe" && payment.status === "PENDING";

  const accountEmail = confirmationEmailFor(profile);
  const sentTo = confirmationSentTo(accountEmail, payment);
  let emailNote: string | null = null;
  if (sentTo) emailNote = t("emailSent", { email: sentTo });
  else if (!accountEmail) emailNote = tCheckout("recipient.noConfirmationEmail");

  let paymentNote: string | null = null;
  if (payment.status === "FAILED") paymentNote = t("paymentFailed");
  else if (payment.status === "PENDING" && payment.method === "CASH_ON_DELIVERY") paymentNote = t("cashDue", { amount: money(totals.total) });
  // An unpaid card order gets the order-page hint in the header instead (the bank may not even be involved yet).
  else if (payment.status === "PENDING" && !awaitingPayment) paymentNote = t("paymentPending");

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 md:py-10">
      <section className="rounded-md border border-border bg-surface p-5 text-center sm:p-8">
        {awaitingPayment ? (
          <Clock aria-hidden="true" className="mx-auto size-14 text-amber-600" strokeWidth={1.75} />
        ) : (
          <CircleCheck aria-hidden="true" className="mx-auto size-14 text-green-600" strokeWidth={1.75} />
        )}
        <h1 className="mt-3 text-2xl font-bold tracking-tight wrap-break-word md:text-3xl">
          {awaitingPayment ? tCheckout("pendingPayment.title", { number: order.number }) : t("heading")}
        </h1>
        {!awaitingPayment && <p className="mt-2 text-lg font-semibold">{t("number", { number: order.number })}</p>}
        <p className="mt-1 text-sm text-muted-foreground">
          {t("placedAt", { date: format.dateTime(new Date(order.createdAt), { dateStyle: "long", timeStyle: "short" }) })}
        </p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("status")}</span>
          <OrderStatusPill status={order.status} />
          {awaitingPayment && <PaymentStatusPill status={payment.status} />}
        </div>
        {awaitingPayment && <p className="mt-3 text-sm wrap-break-word">{tCheckout("pendingPayment.orderPage")}</p>}
        {emailNote && <p className="mt-3 text-sm wrap-break-word">{emailNote}</p>}
        {stripeReturn && <PaymentReturnHandler number={order.number} />}
        <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
          <Link
            href={orderPageHref(order.number)}
            className="inline-flex min-h-11 items-center justify-center rounded-md bg-brand-700 px-5 py-2.5 text-sm font-semibold text-brand-foreground hover:bg-brand-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {awaitingPayment ? tCheckout("pendingPayment.viewOrder") : t("track")}
          </Link>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center justify-center rounded-md border border-border px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            {t("continue")}
          </Link>
        </div>
      </section>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Card title={t("delivery")} icon={delivery.method === "PICKUP" ? <MapPin className="size-5" /> : <Truck className="size-5" />}>
          <p className="text-sm font-semibold">{tDelivery(delivery.method)}</p>
          {delivery.method === "PICKUP" ? (
            <div lang={snapshotLang} className="mt-1 space-y-0.5 text-sm">
              <p className="wrap-break-word">{delivery.name}</p>
              <p className="wrap-break-word text-muted-foreground">{delivery.address}</p>
              {delivery.hours && (
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                  <Clock aria-hidden="true" className="mt-px size-3.5 shrink-0" />
                  <span className="min-w-0 wrap-break-word">{t("hours", { hours: delivery.hours })}</span>
                </p>
              )}
            </div>
          ) : (
            <address className="mt-1 space-y-0.5 text-sm not-italic">
              <span className="block wrap-break-word">{tForm("lines.street", { street: delivery.street, building: delivery.building })}</span>
              {delivery.apartment && <span className="block wrap-break-word">{tForm("lines.apartment", { apartment: delivery.apartment })}</span>}
              <span className="block wrap-break-word">{tForm("lines.city", { postalCode: delivery.postalCode, city: delivery.city })}</span>
              <span className="block">{countryName(locale, delivery.country)}</span>
              {delivery.comment && <span className="block text-xs wrap-break-word text-muted-foreground">{delivery.comment}</span>}
            </address>
          )}
          <div className="mt-3 border-t border-border pt-3">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold">
              <User aria-hidden="true" className="size-4 text-muted-foreground" />
              {t("recipient")}
            </h3>
            <p className="mt-1 text-sm wrap-break-word">{order.recipient.name}</p>
            <p className="text-sm text-muted-foreground">
              <bdi dir="ltr">{order.recipient.phone}</bdi>
            </p>
          </div>
        </Card>

        <Card title={t("payment")} icon={<CreditCard className="size-5" />}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold">{tPayment(payment.method)}</p>
            <PaymentStatusPill status={payment.status} />
          </div>
          {paymentNote && <p className="mt-2 text-sm wrap-break-word text-muted-foreground">{paymentNote}</p>}
          <dl className="mt-3 space-y-2 border-t border-border pt-3 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="min-w-0 wrap-break-word text-muted-foreground">{t("listTotal", { count: totals.itemsCount })}</dt>
              <dd className="shrink-0">{money(totals.listTotal)}</dd>
            </div>
            {totals.itemsDiscount > 0 && (
              <div className="flex justify-between gap-3 text-green-700">
                <dt className="min-w-0 wrap-break-word">{t("itemsDiscount")}</dt>
                <dd className="shrink-0">−{money(totals.itemsDiscount)}</dd>
              </div>
            )}
            {order.promoCode && totals.promoDiscount > 0 && (
              <div className="flex justify-between gap-3 text-green-700">
                <dt className="min-w-0 break-all">{t("promo", { code: order.promoCode })}</dt>
                <dd className="shrink-0">−{money(totals.promoDiscount)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-3">
              <dt className="min-w-0 wrap-break-word text-muted-foreground">{t("deliveryFee")}</dt>
              <dd className={`min-w-0 max-w-[50%] text-end wrap-break-word ${totals.deliveryFee === 0 ? "font-medium text-green-700" : ""}`}>
                {totals.deliveryFee === 0 ? tCommon("free") : money(totals.deliveryFee)}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2 text-base font-bold">
              <dt className="min-w-0 wrap-break-word">{t("total")}</dt>
              <dd className="shrink-0 text-xl text-brand-700">{money(totals.total)}</dd>
            </div>
          </dl>
        </Card>
      </div>

      <section aria-labelledby="order-items" className="mt-4 rounded-md border border-border bg-surface p-4 sm:p-5">
        <h2 id="order-items" className="mb-2 text-base font-bold">
          {t("items")}
        </h2>
        <ul className="divide-y divide-border">
          {order.items.map((item) => {
            const title = (
              <>
                {item.brand && <span className="font-semibold">{item.brand} / </span>}
                {item.name}
              </>
            );
            return (
              <li key={item.id} className="flex gap-3 py-3">
                <div className="relative aspect-[3/4] w-14 shrink-0 overflow-hidden rounded-sm bg-surface-muted">
                  {item.imageUrl && <Image src={item.imageUrl} alt="" fill sizes="56px" className="object-cover" />}
                </div>
                <div className="min-w-0 flex-1">
                  <p lang={snapshotLang} className="line-clamp-2 text-sm wrap-break-word">
                    {item.slug ? (
                      <Link href={`/p/${item.slug}`} className="hover:text-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700">
                        {title}
                      </Link>
                    ) : (
                      title
                    )}
                  </p>
                  {item.variant && (
                    <p lang={snapshotLang} className="mt-0.5 text-xs wrap-break-word text-muted-foreground">
                      {item.variant}
                    </p>
                  )}
                  <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-xs text-muted-foreground">{t("quantityPrice", { quantity: item.quantity, price: money(item.unitPrice) })}</span>
                    <span className="text-sm font-semibold">{money(item.lineTotal)}</span>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
