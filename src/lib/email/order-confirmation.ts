/**
 * Order confirmation email (server only).
 *
 * Recipient: the account's VERIFIED email only (never the free-typed
 * checkout email). Language: the customer's preferredLocale, else the locale
 * the order was placed in. Product names and the delivery snapshot are historical copies in
 * the ORDER locale; when that differs from the email language they are tagged
 * with `lang` so screen readers and fonts pick them up correctly.
 * Money: the order's snapshot amounts in its currency (Order.currency), formatted
 * with formatMoney for the email language; the store name is the email
 * language's (admin Settings, getStoreName).
 */
import { getLocaleConfig, type LocaleCode } from "@/config/site";
import { siteUrl } from "@/lib/env";
import { fromDbLocale } from "@/lib/i18n-db";
import { formatMoney } from "@/lib/money";
import { orderCurrencyResolver } from "@/lib/order-currency";
import { parseDeliverySnapshot, type DeliverySnapshot } from "@/lib/order-types";
import { prisma } from "@/lib/prisma";
import { getStoreName } from "@/lib/store-name";
import { EMAIL_COLORS, escapeHtml, renderEmailLayout } from "./html";
import { getEmailSender, getEmailTranslator, type EmailMessage } from "./index";

const round2 = (value: number): number => Math.round(value * 100) / 100;

function countryName(code: string, locale: LocaleCode): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Absolute URL for an image stored as a site-relative path. */
const absoluteUrl = (url: string): string => (url.startsWith("/") ? `${siteUrl()}${url}` : url);

/**
 * Delivery lines (plain text, unescaped) for the snapshot. `orderLocale` marks
 * texts copied from the database in the order locale (pickup point name and
 * address); everything else is in the email language or typed by the shopper.
 */
function deliveryLines(
  snapshot: DeliverySnapshot,
  locale: LocaleCode,
  t: Awaited<ReturnType<typeof getEmailTranslator>>["t"],
): { text: string; orderLocale: boolean }[] {
  const own = (text: string) => ({ text, orderLocale: false });
  if (snapshot.method === "PICKUP") {
    return [
      { text: snapshot.name, orderLocale: true },
      { text: snapshot.address, orderLocale: true },
      own(snapshot.hours ? t("email.order.pickupHours", { hours: snapshot.hours }) : ""),
    ].filter((line) => line.text !== "");
  }
  const streetLine = [snapshot.street, snapshot.building].filter(Boolean).join(", ");
  return [
    own(snapshot.apartment ? `${streetLine}, ${t("email.order.courierApartment", { apartment: snapshot.apartment })}` : streetLine),
    own([snapshot.postalCode, snapshot.city].filter(Boolean).join(" ")),
    own(countryName(snapshot.country, locale)),
    own(snapshot.comment ? t("email.order.courierComment", { comment: snapshot.comment }) : ""),
  ].filter((line) => line.text !== "");
}

/**
 * Where the confirmation may go: the account's own email, and only once it is
 * verified (`emailVerified` set). The recipient email typed at checkout is a
 * contact detail shown in the order, never a destination, so the store's
 * mail server cannot be pointed at third parties.
 */
export function orderConfirmationRecipient(user: { email: string | null; emailVerified: Date | null }): string | null {
  return user.email && user.emailVerified ? user.email : null;
}

/**
 * Renders the confirmation for an order, or returns null when the order does
 * not exist or its account has no verified email (phone-only or unverified
 * customers; see orderConfirmationRecipient).
 */
export async function buildOrderConfirmationEmail(orderId: number): Promise<EmailMessage | null> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      items: { orderBy: { id: "asc" } },
      user: { select: { email: true, emailVerified: true, preferredLocale: true } },
    },
  });
  if (!order) return null;
  const to = orderConfirmationRecipient(order.user);
  if (!to) return null;

  const orderLocale = fromDbLocale(order.locale);
  const locale: LocaleCode = order.user.preferredLocale ? fromDbLocale(order.user.preferredLocale) : orderLocale;
  const { dir } = getLocaleConfig(locale);
  const [{ t, format }, currencyOf, storeName] = await Promise.all([getEmailTranslator(locale), orderCurrencyResolver(), getStoreName(locale)]);
  const currency = currencyOf(order);
  const money = (value: number) => formatMoney(value, currency, locale);
  const placedAt = format.dateTime(order.createdAt, { dateStyle: "long", timeStyle: "short" });
  const c = EMAIL_COLORS;
  /** Wraps order-locale text in a lang span when the email is in another language. */
  const foreign = (text: string): string =>
    orderLocale === locale ? escapeHtml(text) : `<span lang="${escapeHtml(orderLocale)}">${escapeHtml(text)}</span>`;

  const subtotal = Number(order.subtotal);
  const itemsDiscount = Number(order.itemsDiscount);
  const promoDiscount = Number(order.discount);
  const shippingFee = Number(order.shippingFee);
  const total = Number(order.total);
  const units = order.items.reduce((sum, item) => sum + item.quantity, 0);
  const listTotal = round2(subtotal + itemsDiscount);
  const snapshot = parseDeliverySnapshot(order.deliverySnapshot, order.deliveryMethod);
  const orderUrl = `${siteUrl()}/${locale}/account/orders/${encodeURIComponent(order.number)}`;

  const subject = t("email.order.subject", { number: order.number });
  const heading = t("email.order.heading");
  const greeting = t("email.order.greeting", { name: order.recipientName });
  const intro = t("email.order.intro", { number: order.number, date: placedAt });

  // --- Items -----------------------------------------------------------------
  const itemRows = order.items
    .map((item) => {
      const unitPrice = Number(item.unitPrice);
      const basePrice = Number(item.basePriceSnapshot);
      const lineTotal = round2(unitPrice * item.quantity);
      const lineBase = round2(basePrice * item.quantity);
      const image = item.imageSnapshot
        ? `<img src="${escapeHtml(absoluteUrl(item.imageSnapshot))}" width="56" height="75" alt="" style="display:block;width:56px;height:75px;object-fit:cover;border-radius:8px;border:0;">`
        : `<div style="width:56px;height:75px;border-radius:8px;background:${c.surfaceMuted};"></div>`;
      const title = item.brandSnapshot
        ? `<strong>${foreign(item.brandSnapshot)}</strong> / ${foreign(item.nameSnapshot)}`
        : foreign(item.nameSnapshot);
      const variant = item.variantSnapshot
        ? `<div style="color:${c.muted};font-size:12px;">${foreign(item.variantSnapshot)}</div>`
        : "";
      const struck =
        lineBase > lineTotal + 0.005
          ? `<div style="color:${c.muted};font-size:12px;text-decoration:line-through;">${escapeHtml(money(lineBase))}</div>`
          : "";
      return `<tr>
<td width="64" style="padding:8px 0;vertical-align:top;">${image}</td>
<td style="padding:8px 12px;vertical-align:top;text-align:start;">
<div>${title}</div>${variant}
<div style="color:${c.muted};font-size:12px;">${escapeHtml(t("email.order.itemLine", { count: item.quantity, price: money(unitPrice) }))}</div>
</td>
<td style="padding:8px 0;vertical-align:top;text-align:end;white-space:nowrap;"><div style="font-weight:600;">${escapeHtml(money(lineTotal))}</div>${struck}</td>
</tr>`;
    })
    .join("\n");

  // --- Summary ---------------------------------------------------------------
  const summary: { label: string; value: string; strong?: boolean; accent?: boolean }[] = [
    { label: t("email.order.summaryItems", { count: units }), value: money(listTotal) },
  ];
  if (itemsDiscount > 0) summary.push({ label: t("email.order.summaryItemDiscounts"), value: `−${money(itemsDiscount)}`, accent: true });
  if (promoDiscount > 0 && order.promoCode)
    summary.push({ label: t("email.order.summaryPromo", { code: order.promoCode }), value: `−${money(promoDiscount)}`, accent: true });
  summary.push({
    label: t("email.order.summaryDelivery"),
    value: shippingFee > 0 ? money(shippingFee) : t("email.order.summaryDeliveryFree"),
  });
  summary.push({ label: t("email.order.summaryTotal"), value: money(total), strong: true });
  const summaryRows = summary
    .map((row) => {
      const style = row.strong
        ? `font-size:16px;font-weight:700;padding:10px 0 0;border-top:1px solid ${c.border};`
        : `padding:3px 0;${row.accent ? `color:${c.success};` : ""}`;
      return `<tr><td style="${style}text-align:start;">${escapeHtml(row.label)}</td><td style="${style}text-align:end;white-space:nowrap;">${escapeHtml(row.value)}</td></tr>`;
    })
    .join("\n");

  // --- Delivery / recipient / payment ----------------------------------------
  const delivery = deliveryLines(snapshot, locale, t);
  const methodLabel = t(`deliveryMethod.${order.deliveryMethod}`);
  const recipient = [order.recipientName, order.recipientPhone, order.recipientEmail ?? ""].filter(Boolean);
  const paymentMethod = t(`paymentMethod.${order.paymentMethod}`);
  const paymentStatus = t(`paymentStatus.${order.paymentStatus}`);
  const cashNote = order.paymentMethod === "CASH_ON_DELIVERY" && order.paymentStatus === "PENDING" ? t("email.order.paymentCashNote") : "";

  const section = (title: string, inner: string) =>
    `<h2 style="margin:24px 0 8px;font-size:15px;">${escapeHtml(title)}</h2>${inner}`;
  const lines = (values: string[], wrap: (value: string) => string = escapeHtml) =>
    `<div style="color:${c.text};">${values.map(wrap).join("<br>")}</div>`;

  const bodyHtml = `
<h1 style="margin:0 0 8px;font-size:20px;">${escapeHtml(heading)}</h1>
<p style="margin:0 0 4px;">${escapeHtml(greeting)}</p>
<p style="margin:0 0 16px;color:${c.muted};">${escapeHtml(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${c.surfaceMuted};border-radius:8px;">
<tr>
<td style="padding:12px 16px;text-align:start;"><div style="color:${c.muted};font-size:12px;">${escapeHtml(t("email.order.orderNumber"))}</div><div style="font-weight:700;">${escapeHtml(order.number)}</div></td>
<td style="padding:12px 16px;text-align:end;"><div style="color:${c.muted};font-size:12px;">${escapeHtml(t("email.order.orderDate"))}</div><div>${escapeHtml(placedAt)}</div></td>
</tr>
</table>
${section(t("email.order.itemsHeading"), `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-bottom:1px solid ${c.border};">${itemRows}</table>`)}
${section(t("email.order.summaryHeading"), `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${summaryRows}</table>`)}
${section(
  t("email.order.deliveryHeading"),
  `<div style="font-weight:600;">${escapeHtml(methodLabel)}</div>${lines(
    delivery.map((line) => (line.orderLocale ? foreign(line.text) : escapeHtml(line.text))),
    (html) => html,
  )}`,
)}
${section(t("email.order.recipientHeading"), lines(recipient))}
${section(
  t("email.order.paymentHeading"),
  lines([`${t("email.order.paymentMethodLabel")}: ${paymentMethod}`, `${t("email.order.paymentStatusLabel")}: ${paymentStatus}`]) +
    (cashNote ? `<p style="margin:8px 0 0;color:${c.muted};">${escapeHtml(cashNote)}</p>` : ""),
)}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 8px;">
<tr><td style="background:${c.brand};border-radius:8px;"><a href="${escapeHtml(orderUrl)}" style="display:inline-block;padding:12px 24px;color:${c.brandForeground};font-weight:600;text-decoration:none;">${escapeHtml(t("email.order.viewOrder"))}</a></td></tr>
</table>
<p style="margin:0;color:${c.muted};font-size:12px;">${escapeHtml(t("email.order.viewOrderHint"))}</p>`;

  const footer = t("email.order.footer", { storeName });
  // `storeName` (the header line) is optional in the layout; a variable keeps this compiling either way.
  const layout: Parameters<typeof renderEmailLayout>[0] & { storeName?: string } = {
    lang: locale,
    dir,
    title: subject,
    preheader: t("email.order.preheader"),
    bodyHtml,
    footer,
    storeName,
  };
  const html = renderEmailLayout(layout);

  const text = [
    heading,
    "",
    greeting,
    intro,
    "",
    `${t("email.order.orderNumber")}: ${order.number}`,
    `${t("email.order.orderDate")}: ${placedAt}`,
    "",
    `${t("email.order.itemsHeading")}:`,
    ...order.items.map((item) => {
      const name = item.brandSnapshot ? `${item.brandSnapshot} / ${item.nameSnapshot}` : item.nameSnapshot;
      const variant = item.variantSnapshot ? ` (${item.variantSnapshot})` : "";
      const unitPrice = Number(item.unitPrice);
      return `- ${name}${variant}: ${t("email.order.itemLine", { count: item.quantity, price: money(unitPrice) })} = ${money(round2(unitPrice * item.quantity))}`;
    }),
    "",
    `${t("email.order.summaryHeading")}:`,
    ...summary.map((row) => `${row.label}: ${row.value}`),
    "",
    `${t("email.order.deliveryHeading")}: ${methodLabel}`,
    ...delivery.map((line) => line.text),
    "",
    `${t("email.order.recipientHeading")}:`,
    ...recipient,
    "",
    `${t("email.order.paymentHeading")}:`,
    `${t("email.order.paymentMethodLabel")}: ${paymentMethod}`,
    `${t("email.order.paymentStatusLabel")}: ${paymentStatus}`,
    ...(cashNote ? [cashNote] : []),
    "",
    t("email.order.textOrderLink", { url: orderUrl }),
    "",
    footer,
  ].join("\n");

  return { to, subject, html, text, fromName: storeName };
}

/**
 * Sends the confirmation for `orderId` through `getEmailSender()`. Never
 * throws: a failed email must not fail the order, so errors are logged.
 */
export async function sendOrderConfirmation(orderId: number): Promise<void> {
  try {
    const message = await buildOrderConfirmationEmail(orderId);
    if (!message) {
      console.info(`[email] order ${orderId}: the account has no verified email address, confirmation skipped`);
      return;
    }
    await getEmailSender().send(message);
  } catch (error) {
    console.error(`[email] order ${orderId}: confirmation failed`, error);
  }
}
