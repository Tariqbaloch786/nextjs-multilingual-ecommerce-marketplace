import { Ban, Printer, UserRound } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getFormatter, getTranslations, setRequestLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { AuditLogPanel } from "@/components/admin/audit/AuditLogPanel";
import { AdminOrderItems } from "@/components/admin/orders/AdminOrderItems";
import { OrderNoteForm } from "@/components/admin/orders/OrderNoteForm";
import { ORDER_NUMBER_PATTERN } from "@/components/admin/orders/order-rules";
import { OrderStatusPanel, type StatusEmailMode } from "@/components/admin/orders/OrderStatusPanel";
import { adminRoutes } from "@/components/admin/shell/nav";
import { PageHeader } from "@/components/admin/shell/PageHeader";
import { buttonClasses } from "@/components/admin/ui/Button";
import { StatusBadge } from "@/components/admin/ui/StatusBadge";
import { paymentDisplayStatus } from "@/components/orders/order-display";
import { OrderDeliveryInfo } from "@/components/orders/OrderDeliveryInfo";
import { OrderStatusBadge, PaymentStatusBadge } from "@/components/orders/OrderStatusBadge";
import { OrderTimeline } from "@/components/orders/OrderTimeline";
import { OrderTotals } from "@/components/orders/OrderTotals";
import { DEFAULT_CURRENCY, getLocaleConfig } from "@/config/site";
import { Link } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";
import { requireStaffPage } from "@/lib/admin/access";
import { getAdminOrder } from "@/lib/admin/orders";
import { BASE_DISPLAY_CURRENCY, formatMoney } from "@/lib/money";
import { getStoreSettings } from "@/lib/settings";

type Props = {
  params: Promise<{ locale: string; number: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, number } = await params;
  if (!hasLocale(routing.locales, locale) || !ORDER_NUMBER_PATTERN.test(number)) return {};
  const t = await getTranslations({ locale, namespace: "admin.orders.detail" });
  return { title: t("title", { number }) };
}

function Card({ title, titleId, children, actions }: { title: string; titleId: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section aria-labelledby={titleId} className="min-w-0 rounded-md border border-border bg-surface p-4 md:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold wrap-break-word">
          {title}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-end wrap-break-word">{children}</dd>
    </div>
  );
}

/**
 * /admin/orders/{number} — the order for staff. Admins: status changes,
 * totals, customer contact, payment reference and the internal note.
 * Sellers: only their lines and their subtotal, the delivery destination and
 * the recipient's name (no contact details, totals, promo or note); orders
 * without their items are a 404. Amounts are the order's snapshot in its own
 * currency; for an order not placed in USD the admin also sees the total in USD
 * and the exchange rate it was placed at. Admins also get the order's change
 * history (AuditLogPanel: status changes, refunds, marked paid, note edits).
 */
export default async function AdminOrderPage({ params }: Props) {
  const { locale, number } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const user = await requireStaffPage(locale, adminRoutes.order(number));
  if (!ORDER_NUMBER_PATTERN.test(number)) notFound();
  const order = await getAdminOrder(user, number, locale);
  if (!order) notFound();

  const [t, tOrders, tNav, tMethod, tShell, format] = await Promise.all([
    getTranslations("admin.orders.detail"),
    getTranslations("orders"),
    getTranslations("admin.nav"),
    getTranslations("paymentMethod"),
    getTranslations("admin.shell"),
    getFormatter(),
  ]);
  const admin = order.view === "admin";
  const settings = admin ? await getStoreSettings() : null;
  const emailMode: StatusEmailMode = !settings?.statusEmails ? "off" : order.customer?.email && order.customer.emailVerified ? "send" : "unverified";
  const dateTime = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const money = (value: number) => formatMoney(value, order.displayCurrency, locale);
  const snapshotLang = order.locale === locale ? undefined : order.locale;
  const invoiceHref = `${adminRoutes.order(order.number)}/invoice`;

  return (
    <>
      <PageHeader
        title={t("title", { number: order.number })}
        back={{ href: "/admin/orders", label: t("back") }}
        breadcrumbs={[{ label: tNav("orders"), href: "/admin/orders" }, { label: order.number }]}
        description={<time dateTime={order.createdAt}>{t("placedOn", { date: format.dateTime(new Date(order.createdAt), { dateStyle: "long", timeStyle: "short" }) })}</time>}
        meta={
          <>
            <OrderStatusBadge status={order.status} />
            <PaymentStatusBadge status={paymentDisplayStatus({ status: order.status, paymentStatus: order.payment.status })} />
          </>
        }
        actions={
          <Link href={invoiceHref} className={buttonClasses({ variant: "secondary" })}>
            <Printer aria-hidden="true" className="size-[18px]" />
            {t("printInvoice")}
          </Link>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          {admin ? (
            <Card title={t("statusTitle")} titleId="order-status">
              <OrderStatusPanel
                number={order.number}
                status={order.status}
                paymentMethod={order.payment.method}
                paymentStatus={order.payment.status}
                provider={order.payment.provider}
                hasPaymentReference={order.payment.reference !== null}
                promoCode={order.promoCode}
                nextStatuses={order.nextStatuses}
                email={emailMode}
                total={order.totals?.total ?? 0}
                currency={order.displayCurrency}
              />
            </Card>
          ) : (
            <p role="note" className="rounded-md border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900 wrap-break-word">
              {t("sellerNotice")}
            </p>
          )}

          <Card title={admin ? t("itemsTitle") : t("itemsTitleSeller")} titleId="order-items">
            <AdminOrderItems items={order.items} currency={order.displayCurrency} snapshotLocale={order.locale} />
            {!admin && (
              <dl className="mt-3 border-t border-border pt-3 text-sm">
                <div className="flex justify-between gap-3 font-semibold">
                  <dt>{t("sellerSubtotal", { count: order.itemsCount })}</dt>
                  <dd className="shrink-0">{money(order.itemsSubtotal)}</dd>
                </div>
              </dl>
            )}
          </Card>

          <Card title={t("timelineTitle")} titleId="order-timeline">
            <OrderTimeline steps={order.timeline} paymentMethod={order.payment.method} labelledBy="order-timeline" />
            <h3 id="order-history" className="mt-5 mb-2 text-sm font-semibold">
              {t("historyTitle")}
            </h3>
            <ol aria-labelledby="order-history" className="space-y-1.5 text-sm">
              {[...order.events].reverse().map((event, index) => (
                <li key={`${event.status}-${event.createdAt}-${index}`} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <time dateTime={event.createdAt} className="w-40 shrink-0 text-muted-foreground tabular-nums">
                    {dateTime(event.createdAt)}
                  </time>
                  <OrderStatusBadge status={event.status} />
                </li>
              ))}
            </ol>
          </Card>

          {/* Who changed the status, refunded, marked paid or edited the note (sellers never change orders). */}
          {admin && <AuditLogPanel locale={locale} user={user} entity="order" entityId={order.id} headingId="order-audit" />}
        </div>

        <div className="min-w-0 space-y-4">
          {admin && order.totals && (
            <Card title={tOrders("summary.title")} titleId="order-summary">
              <OrderTotals totals={order.totals} currency={order.displayCurrency} promoCode={order.promoCode} />
              {order.usdTotal !== null && (
                <dl className="mt-3 space-y-1.5 border-t border-border pt-3 text-xs">
                  <Row label={t("usdTotal", { currency: DEFAULT_CURRENCY })}>
                    <span className="font-semibold tabular-nums">{formatMoney(order.usdTotal, BASE_DISPLAY_CURRENCY, locale)}</span>
                  </Row>
                  <Row label={t("exchangeRate")}>
                    <span dir="ltr" className="tabular-nums">
                      {t("exchangeRateValue", {
                        base: DEFAULT_CURRENCY,
                        rate: format.number(order.exchangeRate, { maximumFractionDigits: 8 }),
                        code: order.currency,
                      })}
                    </span>
                  </Row>
                </dl>
              )}
            </Card>
          )}

          {admin && order.customer && (
            <Card
              title={t("customerTitle")}
              titleId="order-customer"
              actions={
                <Link href={adminRoutes.customer(order.customer.id)} className={buttonClasses({ variant: "ghost", size: "sm" })}>
                  <UserRound aria-hidden="true" className="size-4" />
                  {t("openCustomer")}
                </Link>
              }
            >
              <dl className="space-y-2 text-sm">
                <Row label={t("customerName")}>{order.customer.name ?? <span className="text-muted-foreground">{tShell("unnamed")}</span>}</Row>
                {order.customer.email && (
                  <Row label={t("email")}>
                    <span className="break-all">{order.customer.email}</span>{" "}
                    <StatusBadge tone={order.customer.emailVerified ? "success" : "warning"}>
                      {order.customer.emailVerified ? t("verified") : t("notVerified")}
                    </StatusBadge>
                  </Row>
                )}
                {order.customer.phone && (
                  <Row label={t("phone")}>
                    <span dir="ltr">{order.customer.phone}</span>
                  </Row>
                )}
                <Row label={t("emailLanguage")}>
                  {order.customer.preferredLocale ? getLocaleConfig(order.customer.preferredLocale).nativeName : t("emailLanguageDefault")}
                </Row>
                <Row label={t("customerOrders")}>{t("ordersCount", { count: order.customer.ordersCount })}</Row>
              </dl>
              {order.customer.isBlocked && (
                <p className="mt-3 flex items-center gap-1.5 text-sm text-danger">
                  <Ban aria-hidden="true" className="size-4 shrink-0" />
                  {t("customerBlocked")}
                </p>
              )}
            </Card>
          )}

          <Card title={tOrders("recipient.title")} titleId="order-recipient">
            <div className="space-y-0.5 text-sm wrap-break-word">
              <p lang={snapshotLang} className="font-medium">
                {order.recipient.name}
              </p>
              {order.recipient.phone && (
                <p dir="ltr" className="text-start text-muted-foreground">
                  {order.recipient.phone}
                </p>
              )}
              {order.recipient.email && <p className="break-all text-muted-foreground">{order.recipient.email}</p>}
            </div>
          </Card>

          <Card title={tOrders("delivery.title")} titleId="order-delivery">
            <OrderDeliveryInfo delivery={order.delivery} snapshotLocale={order.locale} />
          </Card>

          <Card title={tOrders("payment.title")} titleId="order-payment">
            <dl className="space-y-2 text-sm">
              <Row label={tOrders("payment.method")}>{tMethod(order.payment.method)}</Row>
              {order.payment.provider && <Row label={t("provider")}>{t(`providers.${order.payment.provider}`)}</Row>}
              <Row label={tOrders("payment.status")}>
                <PaymentStatusBadge status={paymentDisplayStatus({ status: order.status, paymentStatus: order.payment.status })} />
              </Row>
              {order.payment.paidAt && (
                <Row label={t("paidAt")}>
                  <time dateTime={order.payment.paidAt}>{dateTime(order.payment.paidAt)}</time>
                </Row>
              )}
              {order.payment.reference && (
                <Row label={t("reference")}>
                  <span className="font-mono text-xs break-all">{order.payment.reference}</span>
                </Row>
              )}
            </dl>
          </Card>

          {admin && (
            <Card title={t("noteTitle")} titleId="order-note">
              <OrderNoteForm number={order.number} note={order.internalNote} />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
