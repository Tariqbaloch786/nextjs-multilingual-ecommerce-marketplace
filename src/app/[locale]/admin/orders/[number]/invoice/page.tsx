import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import type { ReactNode } from "react";
import { InvoiceToolbar } from "@/components/admin/orders/InvoiceToolbar";
import { ORDER_NUMBER_PATTERN } from "@/components/admin/orders/order-rules";
import { adminRoutes } from "@/components/admin/shell/nav";
import { paymentDisplayStatus } from "@/components/orders/order-display";
import { getLocaleConfig, isLocaleCode, type LocaleCode } from "@/config/site";
import { routing } from "@/i18n/routing";
import { requireStaffPage } from "@/lib/admin/access";
import { getAdminOrder } from "@/lib/admin/orders";
import { getEmailTranslator } from "@/lib/email";
import { formatMoney } from "@/lib/money";
import { getStoreName } from "@/lib/store-name";

type Props = {
  params: Promise<{ locale: string; number: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale, number } = await params;
  if (!hasLocale(routing.locales, locale) || !ORDER_NUMBER_PATTERN.test(number)) return {};
  const t = await getTranslations({ locale, namespace: "admin.invoice.toolbar" });
  return { title: t("metaTitle", { number }) };
}

function countryName(code: string, locale: LocaleCode): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 break-inside-avoid">
      <h2 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{title}</h2>
      <div className="space-y-0.5 wrap-break-word">{children}</div>
    </section>
  );
}

/**
 * /admin/orders/{number}/invoice?lang=<code> — printable invoice (A4) in the
 * chosen language (default: the order's language). Texts come from the
 * `admin.invoice` messages of that language with English filling keys that are
 * not translated yet (getEmailTranslator), so a printed invoice never shows a
 * raw key. Product names and pickup point texts are the order's snapshots (in
 * the order language, tagged with `lang`). Sellers get only their lines and
 * their subtotal, without the customer's contact details. The admin chrome
 * and the toolbar are hidden when printing. Amounts are the order's snapshot in
 * the currency it was placed in; the store name is the invoice language's
 * (admin Settings).
 */
export default async function AdminInvoicePage({ params, searchParams }: Props) {
  const { locale, number } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const query = await searchParams;
  const requested = typeof query.lang === "string" ? query.lang : null;
  const orderHref = adminRoutes.order(number);
  const user = await requireStaffPage(locale, `${orderHref}/invoice${requested ? `?lang=${encodeURIComponent(requested)}` : ""}`);
  if (!ORDER_NUMBER_PATTERN.test(number)) notFound();

  const lang: LocaleCode | null = requested && isLocaleCode(requested) ? requested : null;
  const order = await getAdminOrder(user, number, lang ?? locale);
  if (!order) notFound();
  const invoiceLang: LocaleCode = lang ?? order.locale;
  const { dir } = getLocaleConfig(invoiceLang);
  const [{ t, format }, storeName] = await Promise.all([getEmailTranslator(invoiceLang), getStoreName(invoiceLang)]);

  const admin = order.view === "admin";
  const money = (value: number) => formatMoney(value, order.displayCurrency, invoiceLang);
  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "long" });
  /** Snapshot text (order language), tagged when the invoice is in another language. */
  const snapshotLang = order.locale === invoiceLang ? undefined : order.locale;
  const delivery = order.delivery;
  const payment = paymentDisplayStatus({ status: order.status, paymentStatus: order.payment.status });
  const sellerName = order.items.find((item) => item.seller)?.seller ?? null;

  return (
    <>
      <style>{"@page { size: A4; margin: 14mm; }"}</style>
      <InvoiceToolbar orderHref={orderHref} lang={invoiceLang} />

      <article
        lang={invoiceLang}
        dir={dir}
        aria-label={t("admin.invoice.documentTitle", { number: order.number })}
        className="mx-auto max-w-[210mm] rounded-md border border-border bg-surface p-4 text-sm text-foreground sm:p-8 md:p-10 print:max-w-none print:rounded-none print:border-0 print:p-0 print:text-[10.5pt]"
      >
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-brand-700 pb-4">
          <div className="min-w-0">
            <p className="text-xl font-extrabold text-brand-700">{storeName}</p>
            <h1 className="mt-1 text-2xl font-bold">{t("admin.invoice.title")}</h1>
          </div>
          <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-sm">
            <dt className="text-muted-foreground">{t("admin.invoice.orderNumber")}</dt>
            <dd className="text-end font-semibold">{order.number}</dd>
            <dt className="text-muted-foreground">{t("admin.invoice.orderDate")}</dt>
            <dd className="text-end">
              <time dateTime={order.createdAt}>{date(order.createdAt)}</time>
            </dd>
            <dt className="text-muted-foreground">{t("admin.invoice.issued")}</dt>
            <dd className="text-end">{format.dateTime(new Date(), { dateStyle: "long" })}</dd>
          </dl>
        </header>

        <div className="grid gap-4 border-b border-border py-4 sm:grid-cols-2">
          <Block title={t("admin.invoice.customer")}>
            <p lang={snapshotLang} className="font-medium">
              {order.recipient.name}
            </p>
            {order.recipient.phone && (
              <p dir="ltr" className="text-start">
                {order.recipient.phone}
              </p>
            )}
            {order.recipient.email && <p className="break-all">{order.recipient.email}</p>}
          </Block>
          <Block title={t("admin.invoice.delivery")}>
            <p className="font-medium">{t(`deliveryMethod.${delivery.method}`)}</p>
            {delivery.method === "PICKUP" ? (
              <>
                {delivery.name && <p lang={snapshotLang}>{delivery.name}</p>}
                {delivery.address && <p lang={snapshotLang}>{delivery.address}</p>}
                {delivery.hours && <p>{t("admin.invoice.pickupHours", { hours: delivery.hours })}</p>}
              </>
            ) : (
              <>
                <p>{t("addressForm.lines.street", { street: delivery.street, building: delivery.building })}</p>
                {delivery.apartment && <p>{t("addressForm.lines.apartment", { apartment: delivery.apartment })}</p>}
                <p>{t("addressForm.lines.city", { postalCode: delivery.postalCode, city: delivery.city })}</p>
                {delivery.country && <p>{countryName(delivery.country, invoiceLang)}</p>}
              </>
            )}
          </Block>
        </div>

        <section className="py-4">
          <h2 className="sr-only">{t("admin.invoice.items")}</h2>
          {!admin && sellerName && <p className="mb-3 text-xs text-muted-foreground">{t("admin.invoice.sellerNote", { seller: sellerName })}</p>}
          {/* relative: keeps the sr-only spans inside the scroll box (absolute elements escape a static scroll container). */}
          <div className="relative overflow-x-auto print:overflow-visible">
            <table className="w-full min-w-[18rem] border-collapse text-sm">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th scope="col" className="py-2 pe-3 text-start font-semibold">
                    {t("admin.invoice.columns.item")}
                  </th>
                  <th scope="col" className="px-2 py-2 text-end font-semibold whitespace-nowrap">
                    {t("admin.invoice.columns.quantity")}
                  </th>
                  <th scope="col" className="px-2 py-2 text-end font-semibold whitespace-nowrap">
                    {t("admin.invoice.columns.unitPrice")}
                  </th>
                  <th scope="col" className="py-2 ps-2 text-end font-semibold whitespace-nowrap">
                    {t("admin.invoice.columns.total")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.id} className="break-inside-avoid border-b border-border align-top">
                    <td className="py-2 pe-3">
                      <p lang={snapshotLang} className="wrap-break-word">
                        {item.brand && <span className="font-semibold">{item.brand} / </span>}
                        {item.name}
                      </p>
                      {item.variant && (
                        <p lang={snapshotLang} className="text-xs text-muted-foreground wrap-break-word">
                          {item.variant}
                        </p>
                      )}
                      {item.sku && <p className="font-mono text-xs text-muted-foreground">{t("admin.invoice.sku", { sku: item.sku })}</p>}
                    </td>
                    <td className="px-2 py-2 text-end tabular-nums">{format.number(item.quantity)}</td>
                    <td className="px-2 py-2 text-end whitespace-nowrap tabular-nums">
                      {money(item.unitPrice)}
                      {item.basePrice > item.unitPrice && (
                        <s className="block text-xs text-muted-foreground">
                          <span className="sr-only">{t("admin.invoice.listPrice")} </span>
                          {money(item.basePrice)}
                        </s>
                      )}
                    </td>
                    <td className="py-2 ps-2 text-end font-semibold whitespace-nowrap tabular-nums">{money(item.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <dl className="ms-auto mt-4 w-full max-w-xs space-y-1.5 break-inside-avoid text-sm">
            {admin && order.totals ? (
              <>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{t("admin.invoice.listTotal", { count: order.totals.itemsCount })}</dt>
                  <dd className="shrink-0 tabular-nums">{money(order.totals.listTotal)}</dd>
                </div>
                {order.totals.itemsDiscount > 0 && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground">{t("admin.invoice.itemDiscounts")}</dt>
                    <dd className="shrink-0 tabular-nums">{money(-order.totals.itemsDiscount)}</dd>
                  </div>
                )}
                {order.totals.promoDiscount > 0 && (
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted-foreground wrap-break-word">
                      {order.promoCode ? t("admin.invoice.promo", { code: order.promoCode }) : t("admin.invoice.promoNoCode")}
                    </dt>
                    <dd className="shrink-0 tabular-nums">{money(-order.totals.promoDiscount)}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">{t("admin.invoice.deliveryFee")}</dt>
                  <dd className="shrink-0 tabular-nums">{order.totals.deliveryFee === 0 ? t("admin.invoice.free") : money(order.totals.deliveryFee)}</dd>
                </div>
                <div className="flex justify-between gap-3 border-t-2 border-foreground pt-2 text-base font-bold">
                  <dt>{t("admin.invoice.total")}</dt>
                  <dd className="shrink-0 tabular-nums">{money(order.totals.total)}</dd>
                </div>
              </>
            ) : (
              <div className="flex justify-between gap-3 border-t-2 border-foreground pt-2 text-base font-bold">
                <dt>{t("admin.invoice.sellerSubtotal", { count: order.itemsCount })}</dt>
                <dd className="shrink-0 tabular-nums">{money(order.itemsSubtotal)}</dd>
              </div>
            )}
          </dl>
        </section>

        <section className="break-inside-avoid border-t border-border pt-4">
          <Block title={t("admin.invoice.payment")}>
            <p>
              {t("admin.invoice.paymentMethod")}: {t(`paymentMethod.${order.payment.method}`)}
            </p>
            <p>
              {t("admin.invoice.paymentStatus")}: {payment === "NOT_CHARGED" ? t("orders.payment.notCharged") : t(`paymentStatus.${payment}`)}
            </p>
            {order.payment.paidAt && <p>{t("admin.invoice.paidOn", { date: date(order.payment.paidAt) })}</p>}
          </Block>
        </section>

        <footer className="mt-6 text-center text-xs text-muted-foreground">{t("admin.invoice.thanks", { storeName })}</footer>
      </article>
    </>
  );
}
